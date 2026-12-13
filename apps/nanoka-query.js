/* global logger, plugin */

/**
 * 图鉴查询
 *
 * 原版靠 Selenium 截图，这里改为直接读 CDN 的详情 JSON，回「图标 + 文字卡片」，
 * 并附上网址链接，完整数据仍以网页为准。
 */
import Config from "../components/Config.js"
import { buildBetaNew } from "../components/Detector.js"
import { buildDiffForConfig } from "../components/Compare.js"
import { mergeDiffs, renderAddedMessage, renderChangedSummary, renderNewItems, renderSummary } from "../components/Diff.js"
import { buildChanges, buildDetailModel, buildNewDetails, renderDetailText } from "../components/Detail.js"
import { ENTITIES, getCategory, getDetail, getDiff, getGi, getManifest, getIcon, pageUrl } from "../components/NanokaApi.js"
import { buildMessage } from "../components/Notifier.js"
import {
  cleanRich,
  elementLabel,
  entryName,
  entityLabel,
  fightPropLabel,
  formatStatValue,
  mdSafe,
  releaseText,
  stars,
  truncate,
  weaponLabel
} from "../components/Text.js"

const T = {
  zh: {
    notFound: query => `未找到「${query}」对应的图鉴`,
    suggest: "您是不是想找",
    searchTitle: query => `查询「${query}」最接近的图鉴：`,
    searchEmpty: query => `未找到与「${query}」相关的图鉴，请换个关键字试试`,
    searchHint: name => `使用 #查看图鉴 <名称> 查看详情，例如：#查看图鉴 ${name}`,
    needName: "请输入要查询的名称，例如：#查看图鉴 达妮卡",
    needKeyword: "请输入要查询的关键字，例如：#查询图鉴 翠绿",
    refineRange: "精炼等级范围为 1-5",
    needWeapon: "请输入武器名称，例如：#查看精3 和璞鸢",
    notWeapon: name => `「${name}」不是武器，精炼只有武器才有`,
    error: message => `数据获取失败，请稍后再试（${message}）`,
    betaEmpty: "当前测试服没有相对正式服的新增内容",
    betaTitle: (latest, live) => `🆕 测试服新增内容\n数据版本：${latest}（正式服 ${live}）`,
    noDiff: version => `站点暂未提供 ${version} 的版本对比清单`
  },
  en: {
    notFound: query => `No entry found for "${query}"`,
    suggest: "Did you mean",
    searchTitle: query => `Closest matches for "${query}":`,
    searchEmpty: query => `Nothing related to "${query}", try another keyword`,
    searchHint: name => `Use #查看图鉴 <name> for details, e.g. #查看图鉴 ${name}`,
    needName: "Please enter a name, e.g. #查看图鉴 Danica",
    needKeyword: "Please enter a keyword, e.g. #查询图鉴 Viridescent",
    refineRange: "Refinement must be 1-5",
    needWeapon: "Please enter a weapon name, e.g. #查看精3 Primordial Jade Winged-Spear",
    notWeapon: name => `"${name}" is not a weapon`,
    error: message => `Failed to load data, please retry later (${message})`,
    betaEmpty: "No new beta content compared with live",
    betaTitle: (latest, live) => `🆕 New beta content\nData version: ${latest} (live ${live})`,
    noDiff: version => `No changelog provided for ${version}`
  }
}

// ============================================================
// 模糊匹配（沿用原版的多策略打分）
// ============================================================

function normalizeName(name) {
  return String(name)
    .toLowerCase()
    .replace(/[\u00b7.\u00bb\u300c\u300d\u300e\u300f\uff08\uff09()[\]\u3010\u3011"'´‘’“”]/g, "")
    .replace(/\s+/g, "")
}

const norm = entry => entry.norm ?? (entry.norm = normalizeName(entry.name))

/** 编辑距离，按 Unicode 码点逐字比较，适配中日韩字符 */
function levenshtein(a, b) {
  const la = a.length
  const lb = b.length
  if (la === 0) return lb
  if (lb === 0) return la
  const prev = new Array(lb + 1)
  const cur = new Array(lb + 1)
  for (let j = 0; j <= lb; j++) prev[j] = j
  for (let i = 1; i <= la; i++) {
    cur[0] = i
    const ca = a.codePointAt(i - 1)
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.codePointAt(j - 1) ? 0 : 1
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
    }
    for (let j = 0; j <= lb; j++) prev[j] = cur[j]
  }
  return prev[lb]
}

/** 字符二元组 Dice 系数（0~1） */
function bigramDice(a, b) {
  if (a.length < 2 || b.length < 2) return 0
  const ga = new Set()
  const gb = new Set()
  for (let i = 0; i < a.length - 1; i++) ga.add(a.slice(i, i + 2))
  for (let i = 0; i < b.length - 1; i++) gb.add(b.slice(i, i + 2))
  if (ga.size === 0 || gb.size === 0) return 0
  let common = 0
  for (const gram of ga) if (gb.has(gram)) common++
  return (2 * common) / (ga.size + gb.size)
}

/** 单字集合 Jaccard 相似度（0~1），弥补二元组对短词失效的问题 */
function charJaccard(a, b) {
  const sa = new Set(a)
  const sb = new Set(b)
  if (sa.size === 0 || sb.size === 0) return 0
  let inter = 0
  for (const char of sa) if (sb.has(char)) inter++
  return inter / (sa.size + sb.size - inter)
}

/** 综合打分：归一化后的查询与条目越接近分越高 */
function scoreEntry(query, entry) {
  if (!query || !entry) return 0
  if (query === entry) return 1000
  let best = 0
  if (entry.startsWith(query)) best = Math.max(best, 900)
  if (entry.includes(query)) best = Math.max(best, 800)
  if (query.includes(entry)) best = Math.max(best, 750)
  const maxLen = Math.max(query.length, entry.length) || 1
  const levSim = 1 - levenshtein(query, entry) / maxLen
  if (levSim > best / 1000) best = Math.max(best, levSim * 600)
  const dice = bigramDice(query, entry)
  if (dice * 500 > best) best = Math.max(best, dice * 500)
  const jac = charJaccard(query, entry)
  if (jac * 400 > best) best = Math.max(best, jac * 400)
  return best
}

// ============================================================
// 数据载入与查找
// ============================================================

let entriesCache = null

/** 当前数据版本下的全部条目（角色 / 圣遗物 / 武器），带 5 分钟内存缓存 */
async function loadEntries() {
  if (entriesCache && Date.now() - entriesCache.at < 5 * 60 * 1000) return entriesCache
  const manifest = await getManifest()
  const gi = getGi(manifest)
  if (!gi?.latest) throw new Error("manifest 中缺少 gi.latest")
  const lang = Config.get().language
  const entries = []
  for (const entity of ENTITIES) {
    const data = await getCategory(gi.latest, entity)
    for (const [id, item] of Object.entries(data)) {
      entries.push({ entity, id, item, name: entryName(entity, item, lang, id) })
    }
  }
  if (entries.length === 0) throw new Error("图鉴数据为空")
  entriesCache = { at: Date.now(), version: String(gi.latest), live: String(gi.live || ""), lang, entries }
  return entriesCache
}

/** 角色的其他形态（10000005-2 之类）与本体同名，查找时只保留本体 */
const isSearchable = entry => entry.name && (entry.entity !== "character" || !entry.id.includes("-"))

/** 依次匹配：完全一致 → 条目包含关键字 → 关键字包含条目 */
function fuzzyMatch(entries, query) {
  const nq = normalizeName(query)
  if (!nq) return null
  const pool = entries.filter(isSearchable)
  const byLength = order => (a, b) => order * (a.name.length - b.name.length)

  const exact = pool.find(entry => norm(entry) === nq)
  if (exact) return exact
  const includes = pool.filter(entry => norm(entry).includes(nq)).sort(byLength(1))
  if (includes.length > 0) return includes[0]
  const reverse = pool.filter(entry => nq.includes(norm(entry))).sort(byLength(-1))
  return reverse[0] || null
}

/** 关键字包含关系的简单建议列表（原版的「您是不是想找」） */
function suggest(entries, query, limit = 5) {
  const nq = normalizeName(query)
  const seen = new Set()
  const out = []
  for (const entry of entries) {
    if (!isSearchable(entry) || seen.has(entry.name)) continue
    const name = norm(entry)
    if (name.includes(nq) || nq.includes(name)) {
      seen.add(entry.name)
      out.push(entry.name)
      if (out.length >= limit) break
    }
  }
  return out
}

// ============================================================
// 文本卡片
// ============================================================

const cardImage = (icon, width, height) => ({ icon, width, height })

/** 角色的抽卡立绘（宽图），取不到时退回头像图标 */
async function characterImage(item) {
  const avatar = String(item?.icon || "")
  const splash = avatar.replace(/^UI_AvatarIcon_/, "UI_Gacha_AvatarImg_")
  if (splash !== avatar && avatar && await getIcon(splash)) return cardImage(splash, 320, 160)
  return cardImage(avatar, 160, 160)
}

/** ctx 为 loadEntries 的返回：{ version, lang, entries, … } */
async function buildCharacterCard(entry, ctx) {
  const lang = ctx.lang
  const zh = lang !== "en"
  const { id, item } = entry
  const detail = await getDetail("character", id, ctx.version, lang).catch(() => null)
  const info = detail?.chara_info || {}
  const lines = [`【${zh ? "角色" : "Character"}】${mdSafe(entry.name)} ${stars(item.rank)}`]

  const basics = [elementLabel(item.element, lang), weaponLabel(item.weapon, lang)].filter(Boolean)
  lines.push(basics.join(" · "))
  if (info.title) lines.push(`${zh ? "称号" : "Title"}：${mdSafe(info.title)}`)
  if (info.native) lines.push(`${zh ? "所属" : "From"}：${mdSafe(info.native)}`)
  if (info.constellation) lines.push(`${zh ? "命座名" : "Constellation"}：${mdSafe(info.constellation)}`)
  if (Array.isArray(info.birth) && info.birth.length === 2 && info.birth[0] > 0) {
    lines.push(zh ? `生日：${info.birth[0]}月${info.birth[1]}日` : `Birthday: ${info.birth[0]}/${info.birth[1]}`)
  }
  lines.push(`${zh ? "实装" : "Released"}：${releaseText(item.release, lang)}`)
  const va = info.va || {}
  if (va.chinese || va.japanese) {
    lines.push(`${zh ? "配音" : "VA"}：${zh ? "中" : "CN"} ${va.chinese || "-"} ／ ${zh ? "日" : "JP"} ${va.japanese || "-"}`)
  }

  const desc = cleanRich(item.desc)
  if (desc) lines.push("", truncate(mdSafe(desc).replace(/\n+/g, " "), 140))

  // 天赋 / 固有天赋 / 命之座：名称 + 描述（截断），让卡片可直接读懂技能效果
  const entryOf = one => ({
    name: mdSafe(cleanRich(one?.name)),
    desc: truncate(mdSafe(cleanRich(one?.desc)), 150)
  })
  const skills = (Array.isArray(detail?.skills) ? detail.skills : []).slice(0, 4).map(entryOf).filter(one => one.desc)
  const passives = (Array.isArray(detail?.passives) ? detail.passives : []).slice(0, 5).map(entryOf).filter(one => one.desc)
  const constellations = (Array.isArray(detail?.constellations) ? detail.constellations : []).slice(0, 6).map(entryOf).filter(one => one.desc)
  for (const one of skills) lines.push("", `${zh ? "天赋" : "Talent"}·${one.name}：${one.desc}`)
  if (passives.length) {
    lines.push("", `${zh ? "固有天赋" : "Passives"}：`)
    for (const one of passives) lines.push(`${one.name}：${one.desc}`)
  }
  if (constellations.length) {
    lines.push("", `${zh ? "命之座" : "Constellations"}：`)
    for (const one of constellations) lines.push(`${one.name}：${one.desc}`)
  }

  lines.push("", `${zh ? "详情" : "Details"}：${pageUrl("character", id)}`)
  return { text: lines.join("\n"), images: [await characterImage(item)] }
}

/** 武器满级（5 星 90 级；等级表缺失时取表内不超过 90 的最大等级）时的副属性 */
function maxLevelSubStats(detail, lang) {
  const out = []
  const props = Array.isArray(detail?.weapon_prop) ? detail.weapon_prop : []
  props.forEach((prop, index) => {
    if (index === 0 && prop.prop_type === "FIGHT_PROP_BASE_ATTACK") return
    // stats_modifier 的键是 prop_type 的小写下划线形式
    const modifier = detail?.stats_modifier?.[String(prop.prop_type || "").toLowerCase()]
    const levels = modifier?.levels
    if (!levels) return
    // 武器满级 90；部分数据的等级表到 100，不能直接取最大键
    const keys = Object.keys(levels).map(Number).filter(Number.isFinite)
    const maxLevel = levels[90] !== undefined ? 90 : Math.max(...keys.filter(level => level <= 90))
    const value = modifier.base * Number(levels[maxLevel])
    out.push({
      label: `${fightPropLabel(prop.prop_type, lang)} ${formatStatValue(value, prop.prop_type)}`,
      maxLevel
    })
  })
  return out
}

async function buildWeaponCard(entry, ctx, refine = 1, { overview = false } = {}) {
  const lang = ctx.lang
  const zh = lang !== "en"
  const { id, item } = entry
  const detail = await getDetail("weapon", id, ctx.version, lang).catch(() => null)
  const lines = [`【${zh ? "武器" : "Weapon"}】${mdSafe(entry.name)} ${stars(item.rank)}`]

  const subs = maxLevelSubStats(detail, lang)
  const basics = [weaponLabel(item.type, lang), ...subs.map(sub => sub.label)]
  lines.push(basics.filter(Boolean).join(" · "))
  const maxLevel = subs[0]?.maxLevel || 90
  lines.push(`${zh ? "基础攻击力" : "Base ATK"}：${item.atk || "-"}（${zh ? `${maxLevel} 级` : `Lv.${maxLevel}`}）`)

  const descOf = one => truncate(mdSafe(cleanRich(one?.desc)), 240)
  // 总览模式（#查看图鉴）：展示精炼 1 与精炼 5，方便看出成长幅度
  if (overview) {
    const r1 = detail?.refinement?.[1]
    const r5 = detail?.refinement?.[5]
    if (r1) lines.push("", `${zh ? "精炼 1" : "R1"}·${cleanRich(r1.name)}：${descOf(r1)}`)
    if (r5) lines.push(`${zh ? "精炼 5" : "R5"}·${cleanRich(r5.name)}：${descOf(r5)}`)
    if (!r1 && cleanRich(item.desc)) lines.push("", truncate(mdSafe(cleanRich(item.desc)), 200))
  } else {
    const refinement = detail?.refinement?.[refine]
    if (refinement) {
      lines.push("", `${zh ? `精炼 ${refine} · ${cleanRich(refinement.name)}` : `R${refine} · ${cleanRich(refinement.name)}`}`)
      lines.push(truncate(mdSafe(cleanRich(refinement.desc)), 300))
    } else if (cleanRich(item.desc)) {
      // 没有精炼数据的武器（皮肤 / 特殊道具）退回描述
      lines.push("", truncate(mdSafe(cleanRich(item.desc)), 200))
    }
  }
  lines.push("", `${zh ? "详情" : "Details"}：${pageUrl("weapon", id)}`)
  return { text: lines.join("\n"), images: [cardImage(String(item.icon || ""), 160, 160)] }
}

/** 套装部位的游戏内展示顺序：生之花 · 时之沙 · 空之杯 · 死之羽 · 理之冠 */
const PART_ORDER = ["equip_shoes", "equip_bracer", "equip_necklace", "equip_ring", "equip_dress"]

async function buildArtifactCard(entry, ctx) {
  const lang = ctx.lang
  const zh = lang !== "en"
  const { id, item } = entry
  const detail = await getDetail("artifact", id, ctx.version, lang).catch(() => null)
  const lines = [`【${zh ? "圣遗物" : "Artifact"}】${mdSafe(entry.name)} ${stars(item.rank)}`]

  // 详情取不到时退回清单里的套装效果
  const affixes = Array.isArray(detail?.affix) && detail.affix.length > 0
    ? detail.affix
    : Object.values(item.set || {})
  for (const affix of affixes) {
    const need = Array.isArray(affix.need) ? affix.need[0] : null
    const head = need ? (zh ? `${need} 件套：` : `${need}-pc: `) : ""
    lines.push(`${head}${truncate(mdSafe(cleanRich(affix.desc)), 260)}`)
  }

  const parts = detail?.parts || {}
  const names = PART_ORDER.filter(key => parts[key]).map(key => cleanRich(parts[key].name)).filter(Boolean)
  if (names.length) lines.push("", `${zh ? "部件" : "Pieces"}：${mdSafe(names.join(" · "))}`)
  lines.push("", `${zh ? "详情" : "Details"}：${pageUrl("artifact", id)}`)
  return { text: lines.join("\n"), images: [cardImage(String(item.icon || ""), 160, 160)] }
}

/** 各分类的卡片构建；#查看图鉴 命中武器时展示精炼 1 / 5 总览 */
const BUILD_CARD = {
  character: (entry, ctx) => buildCharacterCard(entry, ctx),
  artifact: (entry, ctx) => buildArtifactCard(entry, ctx),
  weapon: (entry, ctx) => buildWeaponCard(entry, ctx, 1, { overview: true })
}

// ============================================================
// Plugin 类
// ============================================================

export class NanokaQuery extends plugin {
  constructor() {
    super({
      name: "gi-nanoka-query",
      dsc: "gi.nanoka.cc 图鉴查询",
      event: "message",
      priority: 500,
      rule: [
        { reg: "^#查询图鉴\\s*(.+)$", fnc: "querySearch" },
        { reg: "^#查看图鉴\\s*(.+)$", fnc: "queryIllustrated" },
        { reg: "^#查看精(\\d+)\\s*(.+)$", fnc: "queryWeaponRefine" },
        { reg: "^#查看最新更新$", fnc: "queryLatestDiff" },
        { reg: "^#测试服新内容$", fnc: "queryBetaNew" }
      ]
    })
  }

  /** 统一的出错处理：网络 / 数据问题时回一句话，不让指令静默失败 */
  async run(e, job) {
    try {
      await job()
    } catch (error) {
      logger.error(`[nanoka-query] ${error.message}`)
      await e.reply(T[Config.get().language].error(error.message))
    }
    return true
  }

  /**
   * 发送图鉴卡片：优先渲染成详情图（与推送同款模板），渲染失败退回文字卡片。
   * @param card   文字卡片 { text, images: [{ icon, width, height }] }（兜底用）
   * @param detail buildDetailModel 的输出（可空）
   */
  async sendCard(e, card, detail, { withImage = true } = {}) {
    const content = {
      text: card.text,
      icons: withImage ? (card.images || []).filter(one => one.icon) : [],
      detail,
      detailText: ""
    }
    await e.reply(await buildMessage(content, { withImage }))
    return true
  }

  /** 抓取单个条目的详情并组装渲染数据 */
  async entryDetail(hit, ctx, title) {
    try {
      const newDetails = await buildNewDetails({ [hit.entity]: [{ id: hit.id, item: hit.item }] }, ctx.lang, ctx.version)
      return buildDetailModel({ newDetails, changes: null, lang: ctx.lang, title })
    } catch (error) {
      logger.warn(`[nanoka-query] 构建条目详情失败，改用文字卡片：${error.message}`)
      return null
    }
  }

  /** #查看图鉴 <名称>：依次匹配 角色 → 圣遗物 → 武器 */
  async queryIllustrated() {
    const e = this.e
    const query = e.msg.match(/^#查看图鉴\s*(.+)$/)?.[1]?.trim()
    const text = T[Config.get().language]
    if (!query) return e.reply(text.needName)

    return this.run(e, async () => {
      const ctx = await loadEntries()
      // 与原版一致：依次匹配 角色 → 圣遗物 → 武器
      for (const entity of ["character", "artifact", "weapon"]) {
        const hit = fuzzyMatch(ctx.entries.filter(entry => entry.entity === entity), query)
        if (!hit) continue
        logger.mark(`[nanoka-query] 查看图鉴：${hit.name}（${entity}）`)
        const card = await BUILD_CARD[entity](hit, ctx)
        const detail = await this.entryDetail(hit, ctx, `nanoka 图鉴 · ${hit.name}`)
        return this.sendCard(e, card, detail, { withImage: Config.get().notify.withImage })
      }
      const hints = suggest(ctx.entries, query)
      await e.reply(hints.length > 0
        ? `${text.notFound(mdSafe(query))}\n${text.suggest}：${hints.map(mdSafe).join("、")}`
        : text.notFound(mdSafe(query)))
    })
  }

  /** #查询图鉴 <关键字>：模糊搜索全部图鉴，返回最贴近的 3 个结果 */
  async querySearch() {
    const e = this.e
    const query = e.msg.match(/^#查询图鉴\s*(.+)$/)?.[1]?.trim()
    const text = T[Config.get().language]
    if (!query) return e.reply(text.needKeyword)

    return this.run(e, async () => {
      const { entries, lang } = await loadEntries()
      const nq = normalizeName(query)
      const top = entries
        .filter(isSearchable)
        .map(entry => ({ entry, score: scoreEntry(nq, norm(entry)) }))
        .sort((a, b) => b.score - a.score)
        // 只保留达到一定相似度的结果，避免给出完全不相关的条目
        .filter(scored => scored.score >= 200)
        .slice(0, 3)

      if (top.length === 0) return e.reply(text.searchEmpty(mdSafe(query)))
      const lines = [text.searchTitle(mdSafe(query))]
      top.forEach((scored, index) => {
        lines.push(`${index + 1}. ${mdSafe(scored.entry.name)}（${entityLabel(scored.entry.entity, lang)}）`)
      })
      lines.push("", text.searchHint(top[0].entry.name))
      await e.reply(lines.join("\n"))
    })
  }

  /** #查看精N <武器名> */
  async queryWeaponRefine() {
    const e = this.e
    const match = e.msg.match(/^#查看精(\d+)\s*(.+)$/)
    const text = T[Config.get().language]
    if (!match) return false
    const level = parseInt(match[1], 10)
    const query = match[2].trim()
    if (!query) return e.reply(text.needWeapon)
    if (!(level >= 1 && level <= 5)) return e.reply(text.refineRange)

    return this.run(e, async () => {
      const ctx = await loadEntries()
      const hit = fuzzyMatch(ctx.entries.filter(entry => entry.entity === "weapon"), query)
      if (!hit) return e.reply(text.notFound(mdSafe(query)))
      const card = await buildWeaponCard(hit, ctx, level)
      const detail = await this.entryDetail(hit, ctx, `nanoka 图鉴 · ${hit.name}`)
      return this.sendCard(e, card, detail, { withImage: Config.get().notify.withImage })
    })
  }

  /** #查看最新更新：新增角色 / 新增武器 / 新增圣遗物 / 版本调整 分类多条消息 */
  async queryLatestDiff() {
    const e = this.e
    return this.run(e, async () => {
      const cfg = Config.get()
      const gi = getGi(await getManifest())
      if (!gi?.latest) throw new Error("manifest 中缺少 gi.latest")
      const diff = await getDiff(gi.latest, cfg.language)
      if (!diff || !Array.isArray(diff.items)) return e.reply(T[cfg.language].noDiff(gi.latest))

      const summary = mergeDiffs([diff], { ignoreSections: cfg.diffIgnoreSections })
      const comparison = await buildDiffForConfig([diff], cfg)
      const from = diff.fromVersion
      const to = diff.toVersion
      const withImage = cfg.notify.withImage

      // 新增条目：按分类各自一条消息（文字 + 详情卡）
      const newItems = {}
      for (const entity of ENTITIES) {
        const added = summary.groups?.[entity]?.added || []
        if (added.length === 0) continue
        const data = await getCategory(gi.latest, entity)
        newItems[entity] = added.slice(0, 4)
          .filter(item => data[item.id])
          .map(item => ({ id: item.id, item: data[item.id] }))
      }

      const sendSplit = cfg.splitByCategory !== false
      if (sendSplit) {
        const newDetails = await buildNewDetails(newItems, cfg.language, gi.latest).catch(error => {
          logger.warn(`[nanoka-query] 构建新增详情失败，仅发文字：${error.message}`)
          return null
        })
        const groups = [
          { entity: "character", cards: newDetails?.characters || [] },
          { entity: "weapon", cards: newDetails?.weapons || [] },
          { entity: "artifact", cards: newDetails?.artifacts || [] }
        ]
        for (const group of groups) {
          const entries = newItems[group.entity] || []
          if (entries.length === 0) continue
          const block = renderAddedMessage(group.entity, entries, cfg.language)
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
            lang: cfg.language
          })
          await e.reply(await buildMessage(
            { text: block.lines.join("\n"), icons: block.icons, detail, detailText: "" },
            { withImage }
          ))
        }

        const summaryBlock = renderChangedSummary({
          summary,
          comparison,
          from,
          to,
          isBeta: gi.latest !== gi.live,
          lang: cfg.language,
          maxListed: cfg.maxListed
        })
        const diffDetail = buildDetailModel({ newDetails: { fetched: false }, changes: null, diff: comparison, from, to, lang: cfg.language })
        const diffText = renderDetailText({ newDetails: { fetched: false }, changes: null, comparison, lang: cfg.language })
        logger.mark(`[nanoka-query] 最新更新：${summaryBlock.title}（${comparison.total} 项）`)
        await e.reply(await buildMessage(
          { text: summaryBlock.lines.join("\n"), icons: [], detail: diffDetail, detailText: diffText },
          { withImage }
        ))
        return true
      }

      // 关闭分类发送时退回单条消息
      const block = renderSummary({
        summary,
        from,
        to,
        isBeta: gi.latest !== gi.live,
        lang: cfg.language,
        maxListed: cfg.maxListed,
        comparison
      })
      let detail = null
      let detailText = ""
      try {
        const changes = buildChanges([diff], cfg.language, { ignoreSections: cfg.diffIgnoreSections })
        const newDetails = await buildNewDetails(newItems, cfg.language, gi.latest)
        detail = buildDetailModel({ newDetails, changes, diff: comparison, from, to, lang: cfg.language })
        if (detail) detailText = renderDetailText({ newDetails, changes, comparison, lang: cfg.language })
      } catch (error) {
        logger.warn(`[nanoka-query] 构建更新详情失败，仅发摘要：${error.message}`)
      }
      logger.mark(`[nanoka-query] 最新更新：${block.title}`)
      await e.reply(await buildMessage(
        { text: block.lines.join("\n"), icons: block.icons, detail, detailText },
        { withImage }
      ))
    })
  }

  /** #测试服新内容：manifest 里列出的、测试服相对正式服的新增条目（附天赋 / 精炼 / 套装详情） */
  async queryBetaNew() {
    const e = this.e
    return this.run(e, async () => {
      const cfg = Config.get()
      const { latest, live, newItems } = await buildBetaNew()
      const added = renderNewItems(newItems, cfg.language)
      if (added.count === 0) return e.reply(T[cfg.language].betaEmpty)

      // 详情图：新增角色带天赋 / 命之座描述、武器带精炼效果、圣遗物带套装效果
      let detail = null
      let detailText = ""
      try {
        const newDetails = await buildNewDetails(newItems, cfg.language, latest)
        const zh = cfg.language !== "en"
        detail = buildDetailModel({
          newDetails,
          changes: null,
          lang: cfg.language,
          title: zh ? `nanoka 测试服新增内容（正式服 ${live}）` : `nanoka Beta New Content (live ${live})`
        })
        if (detail) detailText = renderDetailText({ newDetails, changes: null, lang: cfg.language })
      } catch (error) {
        logger.warn(`[nanoka-query] 构建测试服详情失败，仅发摘要：${error.message}`)
      }

      await e.reply(await buildMessage(
        {
          text: [T[cfg.language].betaTitle(latest, live), ...added.lines].join("\n"),
          icons: added.icons,
          detail,
          detailText
        },
        { withImage: cfg.notify.withImage }
      ))
    })
  }
}
