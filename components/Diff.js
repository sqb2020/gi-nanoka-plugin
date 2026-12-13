/**
 * 版本比较与 diff 清单整理
 *
 * 全部是不依赖框架的纯函数，更新推送与 #查看最新更新 共用。
 */
import { ENTITIES, diffPageUrl } from "./NanokaApi.js"
import { isPlainObject } from "./Storage.js"
import {
  elementLabel,
  entryName,
  entityLabelPlural,
  fightPropLabel,
  formatTime,
  mdSafe,
  sectionLabel,
  stars,
  weaponLabel
} from "./Text.js"

/** 单条推送最多带几张图标（手机端大约 3×3 一排） */
export const MAX_ICONS = 9

const STATUSES = ["added", "removed", "changed"]

const T = {
  zh: {
    sep: "、",
    colon: "：",
    brief: text => `（${text}）`,
    versionTitle: tag => `📡 nanoka ${tag}更新`,
    itemsTitle: "🆕 nanoka 新增内容",
    versionLine: (from, to) => `版本：${from} → ${to}`,
    updatedLine: time => `更新时间：${time}`,
    addedTitle: entity => `🆕 新增${entityLabelPlural(entity, "zh")}`,
    changedTitle: "📝 有调整",
    noChange: "本次更新未列出可见变更",
    removed: "已移除",
    details: url => `详情：${url}`,
    more: count => `…另有 ${count} 项`,
    hiddenBrief: "（仅语音 / 故事）",
    changedTitleWith: (total, added, changed) => `📝 版本调整（共 ${total} 项：新增 ${added} · 调整 ${changed}）`,
    fallbackNote: "（站点暂未提供对比清单，以上为按图鉴数据比对的结果）"
  },
  en: {
    sep: ", ",
    colon: ": ",
    brief: text => ` (${text})`,
    versionTitle: tag => `📡 nanoka ${tag} Update`,
    itemsTitle: "🆕 nanoka New Content",
    versionLine: (from, to) => `Version: ${from} → ${to}`,
    updatedLine: time => `Updated: ${time}`,
    addedTitle: entity => `🆕 New ${entityLabelPlural(entity, "en")}`,
    changedTitle: "📝 Changed",
    noChange: "No visible changes listed for this update",
    removed: "removed",
    details: url => `Details: ${url}`,
    more: count => `…and ${count} more`,
    hiddenBrief: " (voice / stories only)",
    changedTitleWith: (total, added, changed) => `📝 Changes (${total} entries: ${added} added · ${changed} changed)`,
    fallbackNote: "(No site changelog yet; the above is compared from list data)"
  }
}

// ============================================================
// 版本号
// ============================================================

/** 版本号比较：按「.」拆段逐段比数字，段数少的在前（7.2 < 7.2.50） */
export function compareVersion(a, b) {
  const left = String(a).split(".")
  const right = String(b).split(".")
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const x = left[i]
    const y = right[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const nx = Number(x)
    const ny = Number(y)
    if (Number.isFinite(nx) && Number.isFinite(ny)) {
      if (nx !== ny) return nx < ny ? -1 : 1
    } else if (x !== y) {
      return x < y ? -1 : 1
    }
  }
  return 0
}

/**
 * 需要依次取 diff 清单的版本：available 中位于 (from, to] 区间的那些。
 * from 已被 CDN 清理、或版本号出现回退时，只取 to 本身。
 */
export function chainVersions(available, from, to) {
  const target = String(to)
  if (!Array.isArray(available) || available.length === 0) return [target]
  const sorted = [...new Set(available.map(String))].sort(compareVersion)
  const toIndex = sorted.indexOf(target)
  if (toIndex === -1) return [target]
  const fromIndex = sorted.indexOf(String(from))
  if (fromIndex === -1 || fromIndex >= toIndex) return [target]
  return sorted.slice(fromIndex + 1, toIndex + 1)
}

// ============================================================
// diff 清单合并
// ============================================================

/**
 * 合并若干份 diff 清单（跨多个版本时逐版本串联）
 * @param diffs           各版本的 diff JSON
 * @param ignoreSections  不参与展示的分区名
 * @returns { from, to, generatedAt, groups, total }
 *          groups: { [entity]: { added: [], changed: [], removed: [] } }
 */
export function mergeDiffs(diffs, { ignoreSections = [] } = {}) {
  const ignore = new Set(ignoreSections)
  const merged = new Map()
  let from = ""
  let to = ""
  let generatedAt = ""

  for (const diff of diffs) {
    if (!isPlainObject(diff) || !Array.isArray(diff.items)) continue
    from ||= diff.fromVersion || ""
    to = diff.toVersion || to
    generatedAt = diff.generatedAt || generatedAt

    for (const raw of diff.items) {
      if (!isPlainObject(raw) || !raw.entity) continue
      const key = `${raw.entity}:${raw.id}`
      const status = STATUSES.includes(raw.status) ? raw.status : "changed"

      const sections = {}
      for (const change of Array.isArray(raw.changes) ? raw.changes : []) {
        const section = change?.section
        if (!section || ignore.has(section)) continue
        sections[section] = (sections[section] || 0) + 1
      }

      const prev = merged.get(key)
      if (!prev) {
        merged.set(key, {
          entity: raw.entity,
          id: String(raw.id),
          status,
          name: String(raw.afterName || raw.name || ""),
          beforeName: String(raw.beforeName || ""),
          icon: String(raw.icon || ""),
          rarity: raw.rarity,
          sections
        })
        continue
      }

      // 跨多个版本的同一条目：先新增后移除则互相抵消，其余情况合并分区计数
      if (prev.status === "added" && status === "removed") {
        merged.delete(key)
        continue
      }
      if (status === "removed") {
        prev.status = "removed"
      } else {
        if (status === "added" || prev.status === "removed") prev.status = "added"
        prev.name = String(raw.afterName || raw.name || prev.name)
        if (raw.icon) prev.icon = String(raw.icon)
        if (raw.rarity !== undefined && raw.rarity !== null) prev.rarity = raw.rarity
      }
      for (const [section, count] of Object.entries(sections)) {
        prev.sections[section] = (prev.sections[section] || 0) + count
      }
    }
  }

  const groups = {}
  let total = 0
  for (const item of merged.values()) {
    // 「变更」条目被忽略分区筛空后不再展示
    if (item.status === "changed" && Object.keys(item.sections).length === 0) continue
    const group = (groups[item.entity] ??= { added: [], changed: [], removed: [] })
    group[item.status].push(item)
    total++
  }
  return { from, to, generatedAt, groups, total }
}

function deepEqual(a, b) {
  if (a === b) return true
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false
  const keysA = Object.keys(a)
  if (keysA.length !== Object.keys(b).length) return false
  return keysA.every(key => deepEqual(a[key], b[key]))
}

/**
 * 没有 diff 清单时的退路：直接比对两个版本的分类清单
 * @returns 与 mergeDiffs 相同的结构，只含单个分类
 */
export function diffCategoryMaps(oldData, newData, entity, lang) {
  const oldMap = isPlainObject(oldData) ? oldData : {}
  const newMap = isPlainObject(newData) ? newData : {}
  const make = (id, item, status, sections = {}) => ({
    entity,
    id,
    status,
    name: entryName(entity, item, lang, id),
    beforeName: "",
    icon: String(item?.icon || ""),
    rarity: item?.rank,
    sections
  })
  const added = []
  const changed = []
  const removed = []
  for (const [id, item] of Object.entries(newMap)) {
    if (!(id in oldMap)) added.push(make(id, item, "added"))
    else if (!deepEqual(oldMap[id], item)) changed.push(make(id, item, "changed", { profile: 1 }))
  }
  for (const [id, item] of Object.entries(oldMap)) {
    if (!(id in newMap)) removed.push(make(id, item, "removed"))
  }
  return { added, changed, removed }
}

// ============================================================
// 文本渲染
// ============================================================

/** 「有调整」里单个条目的括注：技能×362、命座×3、规则术语×4 …… */
export function sectionBrief(item, lang, maxParts = 3) {
  const parts = Object.entries(item?.sections || {}).sort((a, b) => b[1] - a[1])
  if (parts.length === 0) return ""
  const shown = parts.slice(0, maxParts).map(([section, count]) => `${sectionLabel(section, lang)}×${count}`)
  return parts.length > maxParts ? `${shown.join(T[lang].sep)}…` : shown.join(T[lang].sep)
}

/** 把一组变更条目压成一行：同名同括注的合并计数，超出上限折叠 */
export function renderChangedList(items, lang, maxListed = 10) {
  const order = []
  const counts = new Map()
  for (const item of items) {
    const name = mdSafe(item.name || item.beforeName || item.id)
    const brief = item.status === "removed" ? T[lang].removed : sectionBrief(item, lang)
    const key = `${name}|${brief}`
    if (!counts.has(key)) {
      counts.set(key, { name, brief, count: 0 })
      order.push(key)
    }
    counts.get(key).count++
  }
  const listed = order.slice(0, maxListed).map(key => {
    const { name, brief, count } = counts.get(key)
    return `${name}${count > 1 ? `×${count}` : ""}${brief ? T[lang].brief(brief) : ""}`
  })
  const hidden = order.length - listed.length
  if (hidden > 0) listed.push(T[lang].more(hidden))
  return listed.join(T[lang].sep)
}

/** 新增条目的一行：名称 + 星级 + 简要属性，例如「达妮卡 ★★★★★ 雷·双手剑」 */
export function renderItemLine(entity, item, lang, id) {
  const name = mdSafe(entryName(entity, item, lang, id))
  const extra = []
  if (entity === "character") {
    const element = elementLabel(item?.element, lang)
    const weapon = weaponLabel(item?.weapon, lang)
    if (element) extra.push(element)
    if (weapon) extra.push(weapon)
  } else if (entity === "weapon") {
    const type = weaponLabel(item?.type, lang)
    const sub = fightPropLabel(item?.sub, lang)
    if (type) extra.push(type)
    if (sub) extra.push(sub)
  }
  return [name, stars(item?.rank), extra.length ? extra.join("·") : ""].filter(Boolean).join(" ")
}

/** diff 清单里的图标是立绘 / 大图，换回与分类清单一致的小图标 */
function smallIcon(icon) {
  return String(icon || "")
    .replace(/^UI_Gacha_AvatarImg_/, "UI_AvatarIcon_")
    .replace(/^UI_Gacha_EquipIcon_/, "UI_EquipIcon_")
}

/**
 * 渲染「新增条目」小节
 * @param newItems { [entity]: [{ id, item }] }
 * @returns { lines: string[], icons: string[], count: number }
 */
export function renderNewItems(newItems, lang, { withImage = true } = {}) {
  const lines = []
  const icons = []
  let count = 0
  for (const entity of ENTITIES) {
    const entries = Array.isArray(newItems?.[entity]) ? newItems[entity] : []
    if (entries.length === 0) continue
    lines.push("", T[lang].addedTitle(entity))
    for (const entry of entries) {
      lines.push(renderItemLine(entity, entry.item, lang, entry.id))
      count++
      const icon = withImage ? String(entry.item?.icon || "") : ""
      if (icon && icons.length < MAX_ICONS) icons.push(icon)
    }
  }
  return { lines, icons, count }
}

/** 没有版本变化、只是图鉴里多了新条目时的推送块 */
export function renderNewItemsBlock(newItems, lang, { withImage = true } = {}) {
  const added = renderNewItems(newItems, lang, { withImage })
  if (added.count === 0) return null
  return {
    title: T[lang].itemsTitle,
    lines: [T[lang].itemsTitle, ...added.lines],
    icons: added.icons,
    addedCount: added.count,
    changedCount: 0
  }
}

/** 正式服版本号变化时的推送块 */
export function renderLiveBlock(from, to, lang) {
  const text = lang === "en" ? `🎉 Genshin Impact live version: ${from} → ${to}` : `🎉 原神正式服版本：${from} → ${to}`
  return {
    title: lang === "en" ? `Live version ${from} → ${to}` : `正式服版本 ${from} → ${to}`,
    lines: [text],
    icons: [],
    addedCount: 0,
    changedCount: 0
  }
}

/**
 * 「有调整」清单：有对比数据时按对比口径（与对比图一致），否则退回 diff 计数
 * @returns { lines, count }
 */
function buildChangedLines(comparison, summary, lang, maxListed) {
  const text = T[lang]
  const lines = []
  let count = 0
  if (comparison && Array.isArray(comparison.items)) {
    for (const entity of ENTITIES) {
      const items = comparison.items.filter(item => item.entity === entity && item.status !== "added")
      if (items.length === 0) continue
      count += items.length
      // 同名条目（旅行者 / 奇偶各形态）合并成「名字×N（括注）」
      const merged = new Map()
      for (const item of items) {
        const label = item.changeCount > 0 ? text.brief(item.brief) : text.hiddenBrief
        const key = item.name + "|" + label
        const hit = merged.get(key)
        if (hit) hit.count++
        else merged.set(key, { name: item.name, label, count: 1 })
      }
      const listed = [...merged.values()].slice(0, maxListed).map(one =>
        `${mdSafe(one.name)}${one.count > 1 ? `×${one.count}` : ""}${one.label}`
      )
      if (merged.size > maxListed) listed.push(text.more(merged.size - maxListed))
      lines.push(`${entityLabelPlural(entity, lang)}${text.colon}${listed.join(text.sep)}`)
    }
    return { lines, count }
  }
  for (const entity of ENTITIES) {
    const group = summary?.groups?.[entity]
    const items = [...(group?.changed || []), ...(group?.removed || [])]
    if (items.length === 0) continue
    count += items.length
    lines.push(`${entityLabelPlural(entity, lang)}${text.colon}${renderChangedList(items, lang, maxListed)}`)
  }
  return { lines, count }
}

/**
 * 只渲染「版本调整」这一条消息（分类发送时用）：页头 + 有调整清单 + 详情链接
 */
export function renderChangedSummary({ summary, comparison, from, to, isBeta, lang = "zh", maxListed = 10, fallback = false }) {
  const text = T[lang]
  const fromVersion = summary?.from || from
  const toVersion = summary?.to || to
  const title = text.versionTitle(isBeta ? (lang === "en" ? "Beta" : "测试服") : (lang === "en" ? "Live" : "正式服"))
  const lines = [title, text.versionLine(fromVersion, toVersion)]
  if (summary?.generatedAt) lines.push(text.updatedLine(formatTime(summary.generatedAt)))
  const { lines: changedLines, count } = buildChangedLines(comparison, summary, lang, maxListed)
  const total = comparison?.total || 0
  const addedCount = comparison?.addedCount || 0
  const changedCount = comparison?.changedCount || count
  if (comparison) {
    lines.push("", text.changedTitleWith(total, addedCount, changedCount))
    lines.push(...changedLines)
  } else if (changedLines.length > 0) {
    lines.push("", text.changedTitle, ...changedLines)
  } else {
    lines.push("", text.noChange)
  }
  lines.push("", text.details(diffPageUrl(fromVersion, toVersion)))
  const block = {
    title: `${title} ${fromVersion} → ${toVersion}`,
    lines,
    icons: [],
    addedCount,
    changedCount
  }
  if (fallback) block.lines.splice(2, 0, text.fallbackNote)
  return block
}

/**
 * 只渲染「新增角色 / 新增武器 / 新增圣遗物」这一条消息（分类发送时用）
 */
export function renderAddedMessage(entity, entries, lang = "zh") {
  const text = T[lang]
  const lines = [text.addedTitle(entity)]
  const icons = []
  for (const entry of Array.isArray(entries) ? entries : []) {
    lines.push(renderItemLine(entity, entry.item, lang, entry.id))
    const icon = String(entry.item?.icon || "")
    if (icon && icons.length < MAX_ICONS) icons.push(icon)
  }
  return { title: text.addedTitle(entity), lines, icons, addedCount: lines.length - 1, changedCount: 0 }
}

/**
 * 渲染一次数据版本更新的完整摘要
 * @param summary   mergeDiffs 的输出；为 null 表示连退路都没拿到
 * @param newItems  本地快照判定的新增条目 { [entity]: [{ id, item }] }，有则作为「新增」小节
 * @returns { title, lines, icons, addedCount, changedCount }
 */
export function renderSummary({ summary, from, to, isBeta, newItems, lang = "zh", maxListed = 10, fallback = false, comparison = null }) {
  const text = T[lang]
  const fromVersion = summary?.from || from
  const toVersion = summary?.to || to
  const title = text.versionTitle(isBeta ? (lang === "en" ? "Beta" : "测试服") : (lang === "en" ? "Live" : "正式服"))

  const lines = []
  if (summary?.generatedAt) lines.push(text.updatedLine(formatTime(summary.generatedAt)))

  // 新增：优先用本地快照的判定（已按用户配置过滤）；本地没有时退回 diff 清单
  let added = renderNewItems(newItems || {}, lang)
  if (added.count === 0) {
    const fromDiff = {}
    for (const [entity, group] of Object.entries(summary?.groups || {})) {
      // diff 清单里只有 afterName：补成多语言字段，否则名称会退回成条目 ID
      fromDiff[entity] = group.added.map(item => ({
        id: item.id,
        item: { rank: item.rarity, icon: smallIcon(item.icon), zh: item.name, en: item.name }
      }))
    }
    added = renderNewItems(fromDiff, lang)
  }
  lines.push(...added.lines)

  // 有调整：变更 + 移除
  const { lines: changedLines, count: changedCount } = buildChangedLines(comparison, summary, lang, maxListed)
  if (changedLines.length > 0) {
    lines.push("", text.changedTitle, ...changedLines)
  } else if (added.count === 0) {
    lines.push("", text.noChange)
  }

  const header = [title, text.versionLine(fromVersion, toVersion)]
  if (fallback) header.push(text.fallbackNote)
  lines.push("", text.details(diffPageUrl(fromVersion, toVersion)))

  return {
    title: `${title} ${fromVersion} → ${toVersion}`,
    lines: [...header, ...lines],
    icons: added.icons,
    addedCount: added.count,
    changedCount
  }
}
