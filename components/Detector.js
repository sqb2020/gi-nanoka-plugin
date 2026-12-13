/* global logger */

/**
 * 更新检测
 *
 * 一轮检查的流程：
 *   1. 读 manifest，拿到数据版本 gi.latest 与正式服版本 gi.live
 *   2. 读三个分类的清单，与本地快照比对找出「新条目」
 *   3. 数据版本变了：串联中间各版本的 diff 清单，汇总「新增 / 有调整」
 *   4. 组成推送内容入队，更新快照，然后发送
 *
 * 所有请求都成功、数据也完整时才会改动快照（要么全对、要么不动），
 * 避免 CDN 抖动或发布到一半的残缺数据被当成「变更」推给群友。
 */
import Config from "./Config.js"
import {
  MAX_ICONS,
  chainVersions,
  diffCategoryMaps,
  mergeDiffs,
  renderAddedMessage,
  renderChangedSummary,
  renderLiveBlock,
  renderNewItemsBlock,
  renderSummary
} from "./Diff.js"
import { buildDiffForConfig } from "./Compare.js"
import { buildChanges, buildDetailModel, buildNewDetails, renderDetailText } from "./Detail.js"
import { ENTITIES, getCategory, getDiff, getGi, getManifest } from "./NanokaApi.js"
import { enqueue, flushQueue } from "./Notifier.js"
import { loadState, saveState } from "./State.js"
import { entryName } from "./Text.js"

/** 两轮检查之间至少间隔多久（手动触发、启动补查都受此约束） */
export const MIN_CHECK_INTERVAL_MS = 60 * 1000
/** 启动补查的门槛：上次检查距今超过这个时间才真正请求 CDN，否则只补发队列 */
export const STARTUP_CATCHUP_MS = 10 * 60 * 1000
/** 新数据里仍保留的已知条目比例低于此值，视为 CDN 正在发布的残缺数据 */
const MIN_KEEP_RATIO = 0.5
/** 已知条目少于这个数时不做完整度判断（刚建基线时样本太少） */
const MIN_KEEP_SAMPLE = 20

const NOTIFY_KEY = { character: "newCharacter", weapon: "newWeapon", artifact: "newArtifact" }

let running = null
let lastResult = null

/** 正在进行的检查（Promise），没有则为 null */
export const isChecking = () => running
/** 最近一次完成的检查结果 */
export const getLastResult = () => lastResult

/** 角色的其他形态（旅行者的各元素形态、奇偶等），ID 形如 10000005-2 */
const isVariantId = id => /^.+-\d+$/.test(String(id))

/** 新条目要不要推送。不推送的同样会记入快照，只是不出声 */
function shouldNotifyNew(entity, id, cfg) {
  if (entity === "character" && !cfg.notifyCharacterVariants && isVariantId(id)) return false
  if (entity === "weapon" && !cfg.notifyBeyondWeapon && !String(id).startsWith("1")) return false
  return true
}

// ============================================================
// 工具
// ============================================================

/** 数据量骤减说明 CDN 大概率正在发布，本轮作废 */
function assertComplete(data, state) {
  const counts = {}
  for (const entity of ENTITIES) {
    const ids = Object.keys(data[entity] || {})
    if (ids.length === 0) throw new Error(`${entity} 清单为空`)
    const known = state.known[entity]
    if (state.latest && known.length >= MIN_KEEP_SAMPLE) {
      const kept = known.filter(id => ids.includes(id)).length
      if (kept / known.length < MIN_KEEP_RATIO) {
        throw new Error(`${entity} 清单疑似不完整（已知 ${known.length} 项，只剩 ${kept} 项）`)
      }
    }
    counts[entity] = ids.length
  }
  return counts
}

/**
 * 汇总一次数据版本更新的变更
 * @returns { summary, fallback } summary 为 mergeDiffs 的结构；fallback 表示没拿到
 *          站点的 diff 清单、是直接比对图鉴数据得到的
 */
async function buildVersionSummary(from, to, available, lang, cfg) {
  const diffs = []
  for (const version of chainVersions(available, from, to)) {
    try {
      // 先取最新的；网络不稳时退回内存里的缓存
      const diff = await getDiff(version, lang, { fresh: true }).catch(() => getDiff(version, lang).catch(() => null))
      if (diff) diffs.push(diff)
      else logger.warn(`[nanoka] 没有 ${version} 的 diff 清单`)
    } catch (error) {
      logger.warn(`[nanoka] 获取 ${version} 的 diff 清单失败: ${error.message}`)
    }
  }
  if (diffs.length > 0) {
    // 同步构建「旧版本 / 新版本」对比：文字摘要与对比图用同一份口径
    const comparison = await buildDiffForConfig(diffs, cfg)
    return { summary: mergeDiffs(diffs, { ignoreSections: cfg.diffIgnoreSections }), fallback: false, diffs, comparison }
  }

  // 退路：站点没给清单时，直接比对两个版本的分类清单
  logger.warn(`[nanoka] 未取到 ${from} → ${to} 的 diff 清单，改为比对图鉴数据`)
  const groups = {}
  for (const entity of ENTITIES) {
    try {
      const [oldData, newData] = await Promise.all([
        getCategory(from, entity, { fresh: true }),
        getCategory(to, entity, { fresh: true })
      ])
      groups[entity] = diffCategoryMaps(oldData, newData, entity, lang)
    } catch (error) {
      logger.warn(`[nanoka] 比对 ${entity} 失败: ${error.message}`)
    }
  }
  const total = Object.values(groups).reduce((sum, group) => sum + group.added.length + group.changed.length + group.removed.length, 0)
  return {
    summary: total > 0 ? { from, to, generatedAt: "", groups, total } : null,
    fallback: true,
    comparison: null
  }
}

// ============================================================
// 分类消息：新增角色 / 新增武器 / 新增圣遗物 / 版本调整
// ============================================================

async function buildSplitContents({ cfg, lang, latest, live, version, notifyItems }) {
  const contents = []
  const comparison = version.comparison
  const from = version.summary?.from || ""
  const to = version.summary?.to || latest

  let newDetails = null
  try {
    newDetails = await buildNewDetails(notifyItems, lang, latest)
  } catch (error) {
    logger.warn(`[nanoka] 构建新增详情失败，仅发文字：${error.message}`)
  }

  const groups = [
    { entity: "character", cards: newDetails?.characters || [] },
    { entity: "weapon", cards: newDetails?.weapons || [] },
    { entity: "artifact", cards: newDetails?.artifacts || [] }
  ]
  for (const group of groups) {
    const entries = notifyItems[group.entity] || []
    if (entries.length === 0) continue
    const block = renderAddedMessage(group.entity, entries, lang)
    const detail = buildDetailModel({
      newDetails: {
        fetched: group.cards.length > 0,
        characters: group.entity === "character" ? group.cards : [],
        weapons: group.entity === "weapon" ? group.cards : [],
        artifacts: group.entity === "artifact" ? group.cards : []
      },
      changes: null,
      diff: null,
      from,
      to,
      lang
    })
    contents.push({ text: block.lines.join("\n"), icons: block.icons, detail, detailText: "" })
  }

  if (comparison) {
    const summaryBlock = renderChangedSummary({
      summary: version.summary,
      comparison,
      from,
      to,
      isBeta: latest !== live,
      lang,
      maxListed: cfg.maxListed,
      fallback: version.fallback
    })
    const detail = buildDetailModel({ newDetails: { fetched: false }, changes: null, diff: comparison, from, to, lang })
    const detailText = renderDetailText({ newDetails: { fetched: false }, changes: null, comparison, lang })
    contents.push({ text: summaryBlock.lines.join("\n"), icons: [], detail, detailText })
  }
  return contents
}

// ============================================================
// 一轮检查
// ============================================================

/**
 * 执行一轮检查
 * @param force   忽略最小间隔强制请求 CDN
 * @param reason  记日志用：定时 / 启动补查 / 手动
 * @returns 检查结果；若因间隔太近被跳过，返回上一轮的结果并带 skipped: true
 */
export function runCheck({ force = false, reason = "定时" } = {}) {
  if (running) {
    logger.debug("[nanoka] 上一轮检查还没结束，本次跳过")
    return running
  }
  running = (async () => {
    const cfg = Config.get()
    const state = loadState()

    // 离上次检查太近就不再请求 CDN，只补发队列里的推送
    if (!force && Date.now() - state.lastCheck < MIN_CHECK_INTERVAL_MS) {
      await flushQueue()
      return { ...lastResult, skipped: true }
    }
    logger.mark(`[nanoka] 开始检查更新（${reason}）`)

    // 1. 版本号
    const manifest = await getManifest({ fresh: true })
    const gi = getGi(manifest)
    const latest = String(gi?.latest || "")
    const live = String(gi?.live || "")
    if (!latest || !live) throw new Error("manifest 中缺少 gi.latest / gi.live")
    if (Array.isArray(gi.available) && gi.available.length > 0 && !gi.available.includes(latest)) {
      throw new Error(`manifest 异常：available 中没有 latest(${latest})`)
    }

    // 2. 分类清单 + 完整性检查
    const data = {}
    for (const entity of ENTITIES) data[entity] = await getCategory(latest, entity, { fresh: true })
    const counts = assertComplete(data, state)

    const firstRun = !state.latest
    const lang = cfg.language

    // 3. 本地快照判定的新增条目（首跑全部条目都是「新」的，但那只用来建基线、不推送）
    const newIds = {}
    const notifyItems = {}
    for (const entity of ENTITIES) {
      const known = new Set(state.known[entity])
      newIds[entity] = Object.keys(data[entity]).filter(id => !known.has(id))
      notifyItems[entity] = cfg.notify[NOTIFY_KEY[entity]]
        ? newIds[entity].filter(id => shouldNotifyNew(entity, id, cfg)).map(id => ({ id, item: data[entity][id] }))
        : []
    }
    const hasNewItems = !firstRun && Object.values(notifyItems).some(list => list.length > 0)

    // 4. 版本变化
    const latestChanged = !firstRun && latest !== state.latest
    const liveChanged = !firstRun && live !== state.live
    let version = null
    if (latestChanged) {
      version = await buildVersionSummary(state.latest, latest, gi.available, lang, cfg)
    }

    // 5. 组成推送内容
    const blocks = []
    const keyParts = []
    if (latestChanged && cfg.notify.versionDiff) {
      blocks.push(renderSummary({
        summary: version.summary,
        from: state.latest,
        to: latest,
        isBeta: latest !== live,
        newItems: notifyItems,
        lang,
        maxListed: cfg.maxListed,
        fallback: version.fallback,
        comparison: version.comparison
      }))
      keyParts.push(`ver:${state.latest}>${latest}`)
    } else if (hasNewItems) {
      blocks.push(renderNewItemsBlock(notifyItems, lang))
      keyParts.push(`new:${ENTITIES.filter(entity => notifyItems[entity].length > 0)
        .map(entity => `${entity}=${notifyItems[entity].map(entry => entry.id).join(",")}`).join("|")}`)
    }
    if (liveChanged && cfg.notify.liveVersion) {
      blocks.push(renderLiveBlock(state.live, live, lang))
      keyParts.push(`live:${live}`)
    }

    let contents = []
    if (blocks.length > 0) {
      // 分类推送：新增角色 / 新增武器 / 新增圣遗物 / 版本调整 各自一条消息
      const useSplit = cfg.splitByCategory !== false && latestChanged && cfg.notify.versionDiff && Boolean(version?.comparison)
      if (useSplit) {
        contents = await buildSplitContents({ cfg, lang, latest, live, version, notifyItems })
        if (liveChanged && cfg.notify.liveVersion) {
          const liveBlock = renderLiveBlock(state.live, live, lang)
          contents.push({ text: liveBlock.lines.join("\n"), icons: [], detail: null, detailText: "" })
        }
      } else {
        // 版本推送附带详情（新增角色/武器/圣遗物的天赋命座精炼 + diff 的具体改动）；
        // 详情构建失败不影响文字推送，渲染失败时发送端还有 detailText 兜底
        let detail = null
        let detailText = ""
        if (latestChanged && cfg.notify.versionDiff) {
          try {
            const newDetails = await buildNewDetails(notifyItems, lang, latest)
            const changes = buildChanges(version.diffs, lang, { ignoreSections: cfg.diffIgnoreSections })
            // 旧版本 / 新版本 两栏对比：buildVersionSummary 里已构建好，直接复用
            const comparison = version.comparison
            detail = buildDetailModel({
              newDetails,
              changes,
              diff: comparison,
              from: version.summary?.from || state.latest,
              to: version.summary?.to || latest,
              lang
            })
            if (detail) detailText = renderDetailText({ newDetails, changes, comparison, lang })
          } catch (error) {
            logger.warn(`[nanoka] 构建详情失败，仅推送摘要：${error.message}`)
          }
        }

        // 详情挂在合并块上；拆分发送时挂在第一块（版本摘要）
        const withDetail = (content, include = true) =>
          (include && (detail || detailText) ? { ...content, detail, detailText } : content)
        if (cfg.notify.merge) {
          contents = [withDetail({
            text: blocks.map(block => block.lines.join("\n")).join("\n\n"),
            icons: blocks.flatMap(block => block.icons).slice(0, MAX_ICONS)
          })]
        } else {
          contents = blocks.map((block, index) => withDetail(
            { text: block.lines.join("\n"), icons: block.icons },
            index === 0 && latestChanged
          ))
        }
      }
    }

    // 6. 落盘：首次运行只建基线、不推送
    const previousLatest = state.latest
    const previousLive = state.live
    const title = blocks.map(block => block.title).join("；")
    const queued = !firstRun && contents.length > 0
      ? enqueue({ key: keyParts.join("+"), title, contents })
      : false
    if (queued) state.lastChange = Date.now()
    state.latest = latest
    state.live = live
    for (const entity of ENTITIES) {
      state.known[entity] = [...new Set([...state.known[entity], ...Object.keys(data[entity])])].sort()
    }
    state.lastCheck = Date.now()
    saveState()

    if (firstRun) {
      logger.mark(`[nanoka] 已建立基线：数据版本 ${latest}，角色 ${counts.character} / 武器 ${counts.weapon} / 圣遗物 ${counts.artifact}`)
    } else if (blocks.length === 0) {
      logger.mark(`[nanoka] 无更新（数据版本 ${latest}）`)
    }

    // 7. 发送（失败的目标会留在队列里，每轮检查 / Bot 重连时都会补发）
    const flushed = await flushQueue()

    const newNames = {}
    for (const entity of ENTITIES) {
      newNames[entity] = notifyItems[entity].map(entry => entryName(entity, entry.item, lang, entry.id))
    }
    lastResult = {
      at: Date.now(),
      reason,
      latest,
      live,
      firstRun,
      counts,
      changed: blocks.length > 0,
      queued,
      title,
      messages: contents.length,
      blocks: blocks.map(block => ({
        title: block.title,
        addedCount: block.addedCount,
        changedCount: block.changedCount
      })),
      version: latestChanged ? {
        from: version.summary?.from || previousLatest,
        to: version.summary?.to || latest,
        added: blocks[0]?.addedCount || 0,
        changed: blocks[0]?.changedCount || 0,
        fallback: version.fallback
      } : null,
      newNames,
      liveChanged: liveChanged ? { from: previousLive, to: live } : null,
      flushed
    }
    return lastResult
  })().finally(() => {
    running = null
  })
  return running
}

// ============================================================
// 当前测试服新增（manifest.gi.new）
// ============================================================

/**
 * 测试服相对正式服的新增内容，供 #测试服新内容 / #图鉴推送测试 使用
 * @returns { latest, live, newItems: { [entity]: [{ id, item }] } }
 */
export async function buildBetaNew({ fresh = false } = {}) {
  const manifest = await getManifest({ fresh })
  const gi = getGi(manifest)
  if (!gi?.latest) throw new Error("manifest 中缺少 gi.latest")
  const listed = gi.new && typeof gi.new === "object" ? gi.new : {}
  const newItems = {}
  for (const entity of ENTITIES) {
    const ids = Array.isArray(listed[entity]) ? listed[entity].map(String) : []
    newItems[entity] = []
    if (ids.length === 0) continue
    const data = await getCategory(gi.latest, entity)
    for (const id of ids) {
      if (data[id]) newItems[entity].push({ id, item: data[id] })
    }
  }
  return { latest: String(gi.latest), live: String(gi.live || ""), newItems }
}
