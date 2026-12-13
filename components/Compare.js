/**
 * 版本对比（旧版本 / 新版本 两栏）
 *
 * 网站 gi.nanoka.cc/diff 的对比页把同一个条目在新旧两个版本里的内容并排摆开，
 * 这里把 diff 清单还原成同样的结构：
 *   · 每条改动按「分区 → 条目（技能 / 命座 / 术语…）→ 字段」分层归位
 *   · 文本类改动给出完整的旧文 / 新文，并做逐字高亮（旧侧红删、新侧绿增）
 *   · 数值类改动（等级倍率表）按属性行合并，同名属性只留变化的那一档
 *   · 同一段描述在 Lv.1~15 重复出现的，合并成一条并标注等级范围
 *
 * 产出是纯数据（可直接 JSON 落盘进推送队列），渲染交给 resources/detail/diff.html。
 */
import { getDetail } from "./NanokaApi.js"
import { isPlainObject } from "./Storage.js"
import {
  cleanRich,
  elementLabel,
  entityLabel,
  fightPropLabel,
  formatTime,
  richHtml,
  sectionLabel,
  stars,
  truncate,
  weaponLabel
} from "./Text.js"

/** 默认隐藏的分区：语音 / 故事，改动量大且与战斗数据无关 */
export const DEFAULT_HIDE_SECTIONS = ["quotes", "stories"]

/** 网站对比页的分区顺序 */
export const SECTION_ORDER = [
  "profile", "stats", "skills", "passives", "constellations",
  "linkedTerms", "refinement", "setBonuses", "parts", "extras", "stories", "quotes"
]

const ENTITY_ORDER = ["character", "weapon", "artifact"]
const STATUSES = ["added", "removed", "changed"]
/** 图片 / 立绘 / 图标名变化没有阅读价值 */
const IGNORED_FIELDS = new Set(["image", "artwork", "icon", "releaseDate"])

/** 一页最多多高（像素），超过就换一页 */
export const DEFAULT_PAGE_HEIGHT = 3400
/** 一次推送最多出几页对比图（0 表示不限制，内部仍留安全上限） */
const HARD_MAX_PAGES = 40

/** diff 里 labelKey 的展示文案 */
const FIELD_LABELS = {
  zh: {
    name: "名称", description: "描述", desc: "描述", text: "正文", title: "标题",
    unlockCondition: "解锁条件", skillName: "技能名称", attribute: "属性", value: "数值",
    element: "元素", weaponType: "武器类型", rarity: "星级", birthday: "生日",
    constellation: "命座名", region: "所属", effect: "效果", artwork: "立绘",
    hp: "生命值", atk: "攻击力", def: "防御力", baseAtk: "基础攻击力",
    elementalMastery: "元素精通", ascensionBonusType: "突破加成", ascensionBonus: "突破加成数值",
    subStatType: "副属性", subStat: "副属性数值", setEffect: "套装效果",
    "voice.cn": "中文配音", "voice.en": "英文配音", "voice.jp": "日文配音", "voice.kr": "韩文配音"
  },
  en: {
    name: "Name", description: "Description", desc: "Description", text: "Text", title: "Title",
    unlockCondition: "Unlock", skillName: "Skill", attribute: "Attribute", value: "Value",
    element: "Element", weaponType: "Weapon Type", rarity: "Rarity", birthday: "Birthday",
    constellation: "Constellation", region: "Region", effect: "Effect", artwork: "Artwork",
    hp: "HP", atk: "ATK", def: "DEF", baseAtk: "Base ATK",
    elementalMastery: "Elemental Mastery", ascensionBonusType: "Ascension Bonus", ascensionBonus: "Ascension Value",
    subStatType: "Sub Stat", subStat: "Sub Stat Value", setEffect: "Set Effect",
    "voice.cn": "VA (CN)", "voice.en": "VA (EN)", "voice.jp": "VA (JP)", "voice.kr": "VA (KR)"
  }
}

/** extras 分区里按条目类型再分小节 */
const BRANCHES = {
  zh: { namecard: "名片", specialFood: "特色料理", trace: "游迹", costume: "时装", voice: "配音" },
  en: { namecard: "Namecard", specialFood: "Special Dish", trace: "Trace", costume: "Outfit", voice: "Voice" }
}

const TEXTS = {
  zh: {
    title: function (from, to) { return "nanoka 版本对比 " + from + " → " + to },
    overview: "更新总览",
    overviewSub: "全部条目一览（网页同款对比见后页）",
    oldSide: function (version) { return "旧版本 " + version },
    newSide: function (version) { return "新版本 " + version },
    added: "新增", removed: "移除", changed: "调整",
    totalItems: function (count) { return "共 " + count + " 项" },
    changeCount: function (count) { return count + " 处改动" },
    hiddenOnly: "仅有语音 / 故事改动，已按设置隐藏",
    hiddenNote: function (text) { return "已隐藏：" + text },
    nothing: "没有可见的文本改动",
    page: function (index, total) { return "第 " + index + " / " + total + " 页" },
    levelNote: function (from, to) { return "Lv." + from + "–" + to + " 相同" },
    refineNote: function (from, to) { return from === to ? "精炼 " + from : "精炼 " + from + "–" + to },
    refinement: function (level) { return "精炼 " + level },
    pieceSet: function (need) { return need + " 件套" },
    rowFallback: function (index) { return "第 " + (index + 1) + " 行" },
    addedRow: "新增行", removedRow: "移除行", tableNote: "等级倍率 Lv.1",
    morePages: function (count) { return "另有 " + count + " 页未展示，完整内容见网页" },
    footer: "gi.nanoka.cc 图鉴更新推送 · 数据版权同 nanoka 网站",
    entityCounts: function (added, changed) { return "新增 " + added + " · 调整 " + changed }
  },
  en: {
    title: function (from, to) { return "nanoka Version Diff " + from + " → " + to },
    overview: "Overview",
    overviewSub: "All changed entries (side-by-side pages follow)",
    oldSide: function (version) { return "Old " + version },
    newSide: function (version) { return "New " + version },
    added: "Added", removed: "Removed", changed: "Changed",
    totalItems: function (count) { return count + " entries" },
    changeCount: function (count) { return count + " changes" },
    hiddenOnly: "Only voice / story changes, hidden by settings",
    hiddenNote: function (text) { return "Hidden: " + text },
    nothing: "No visible text changes",
    page: function (index, total) { return "Page " + index + " / " + total },
    levelNote: function (from, to) { return "Lv." + from + "–" + to + " identical" },
    refineNote: function (from, to) { return from === to ? "R" + from : "R" + from + "–" + to },
    refinement: function (level) { return "R" + level },
    pieceSet: function (need) { return need + "-pc" },
    rowFallback: function (index) { return "Row " + (index + 1) },
    addedRow: "New row", removedRow: "Removed row", tableNote: "Skill scaling at Lv.1",
    morePages: function (count) { return count + " more pages, see the site for details" },
    footer: "gi.nanoka.cc changelog push · data (c) nanoka.cc",
    entityCounts: function (added, changed) { return "Added " + added + " · Changed " + changed }
  }
}

const iconUrl = icon => icon ? "https://static.nanoka.cc/assets/gi/" + icon + ".webp" : ""

const textOf = (lang) => TEXTS[lang] || TEXTS.zh
const fieldLabel = (key, lang) => (FIELD_LABELS[lang] && FIELD_LABELS[lang][key]) || FIELD_LABELS.zh[key] || String(key || "")

// ============================================================
// 逐字对比高亮
// ============================================================

/** richHtml 的输出 → [{ ch, color, bold }]；只认得 span[color] / strong / b / em / i / br */
function toRuns(html) {
  const runs = []
  const source = String(html || "")
  let color = ""
  let bold = 0
  const tag = /<span style="color:(#[0-9a-fA-F]{3,8})">|<\/span>|<(strong|b)>|<\/(strong|b)>|<(em|i)>|<\/(em|i)>|<br\s*\/?>/g
  let last = 0
  const push = text => {
    for (const ch of Array.from(text)) runs.push({ ch, color, bold: bold > 0 })
  }
  let match = tag.exec(source)
  while (match) {
    push(source.slice(last, match.index))
    if (match[1]) color = match[1]
    else if (match[2]) bold++
    else if (match[3]) bold = Math.max(0, bold - 1)
    else if (match[0].startsWith("<br")) push("\n")
    else if (match[0] === "</span>") color = ""
    last = tag.lastIndex
    match = tag.exec(source)
  }
  push(source.slice(last))
  return runs
}

const runsText = runs => runs.map(one => one.ch).join("")

/** 逐字 LCS：先掐掉公共前后缀，中间部分太大就整段标红/标绿，避免拖垮渲染 */
function diffChars(a, b) {
  const n = a.length
  const m = b.length
  let start = 0
  while (start < n && start < m && a[start] === b[start]) start++
  let endA = n
  let endB = m
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  const aMarks = new Array(n).fill("same")
  const bMarks = new Array(m).fill("same")
  const midN = endA - start
  const midM = endB - start
  if (midN > 0 && midM > 0 && midN * midM <= 400000) {
    // LCS 长度表，回溯出等长片段
    const width = midM + 1
    const table = new Int32Array((midN + 1) * width)
    for (let i = midN - 1; i >= 0; i--) {
      for (let j = midM - 1; j >= 0; j--) {
        table[i * width + j] = a[start + i] === b[start + j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
      }
    }
    let i = 0
    let j = 0
    while (i < midN && j < midM) {
      if (a[start + i] === b[start + j]) {
        i++
        j++
      } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
        aMarks[start + i] = "del"
        i++
      } else {
        bMarks[start + j] = "ins"
        j++
      }
    }
    for (; i < midN; i++) aMarks[start + i] = "del"
    for (; j < midM; j++) bMarks[start + j] = "ins"
  } else {
    for (let i = start; i < endA; i++) aMarks[i] = "del"
    for (let i = start; i < endB; i++) bMarks[i] = "ins"
  }
  return { aMarks, bMarks }
}

const escapeHtml = text => String(text)
  .replace(/&(?!(amp|lt|gt|quot|#\d+|#x[0-9a-f]+);)/gi, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")

/** 把一侧的 runs + 标记拼回 HTML：相邻同色同标记的字符合并到一个 span */
function renderSide(runs, marks) {
  const parts = []
  let buffer = ""
  let style = null
  const flush = () => {
    if (!buffer) return
    const text = escapeHtml(buffer).replace(/\n/g, "<br>")
    if (!style) parts.push(text)
    else {
      const classes = []
      // 未改动的片段不加外层标记，HTML 体积与可读性都更好
      if (style.mark && style.mark !== "same") classes.push(style.mark)
      const inner = style.bold ? "<b>" + text + "</b>" : text
      const body = style.color ? '<span style="color:' + style.color + '">' + inner + "</span>" : inner
      parts.push(classes.length ? '<span class="' + classes.join(" ") + '">' + body + "</span>" : body)
    }
    buffer = ""
  }
  runs.forEach((run, index) => {
    const mark = marks[index] || "same"
    const next = { color: run.color, bold: run.bold, mark }
    if (style && (style.color !== next.color || style.bold !== next.bold || style.mark !== next.mark)) flush()
    style = next
    buffer += run.ch
  })
  flush()
  return parts.join("")
}

/**
 * 一对旧 / 新文本 → 两栏 HTML（旧侧删改标红、新侧新增标绿，关键词色保留）
 * @returns { before, after, changed }
 */
export function highlightPair(beforeHtml, afterHtml) {
  // 入口再走一次白名单清洗：即便调用方直接传了原始富文本，也不会把标签漏进图片
  const beforeRuns = toRuns(richHtml(beforeHtml))
  const afterRuns = toRuns(richHtml(afterHtml))
  const beforeText = runsText(beforeRuns)
  const afterText = runsText(afterRuns)
  if (beforeText === afterText) {
    return { before: renderSide(beforeRuns, []), after: renderSide(afterRuns, []), changed: false }
  }
  const { aMarks, bMarks } = diffChars(Array.from(beforeText), Array.from(afterText))
  return {
    before: renderSide(beforeRuns, aMarks),
    after: renderSide(afterRuns, bMarks),
    changed: true
  }
}

// ============================================================
// diff 清单 → 条目
// ============================================================

/** 合并多份 diff 清单：后出现的版本覆盖同一条目的内容（取最终态） */
export function collectItems(diffs) {
  const map = new Map()
  let from = ""
  let to = ""
  let generatedAt = ""
  for (const diff of Array.isArray(diffs) ? diffs : []) {
    if (!isPlainObject(diff) || !Array.isArray(diff.items)) continue
    from = from || String(diff.fromVersion || "")
    to = String(diff.toVersion || to)
    generatedAt = String(diff.generatedAt || generatedAt)
    for (const raw of diff.items) {
      if (!isPlainObject(raw) || !raw.entity || raw.id === undefined || raw.id === null) continue
      const key = raw.entity + ":" + raw.id
      const status = STATUSES.includes(raw.status) ? raw.status : "changed"
      const changes = Array.isArray(raw.changes) ? raw.changes : []
      const prev = map.get(key)
      if (!prev) {
        map.set(key, {
          entity: String(raw.entity),
          id: String(raw.id),
          status,
          name: String(raw.afterName || raw.name || raw.id),
          beforeName: String(raw.beforeName || ""),
          icon: String(raw.icon || ""),
          rarity: raw.rarity,
          changes: changes.slice()
        })
        continue
      }
      // 先新增后移除互相抵消，其余情况合并状态并取最新内容
      if (prev.status === "added" && status === "removed") {
        map.delete(key)
        continue
      }
      if (status === "removed") {
        prev.status = "removed"
        prev.changes = changes.slice()
        continue
      }
      if (status === "added" || prev.status === "removed") prev.status = "added"
      prev.name = String(raw.afterName || raw.name || prev.name)
      if (raw.icon) prev.icon = String(raw.icon)
      if (raw.rarity !== undefined && raw.rarity !== null) prev.rarity = raw.rarity
      prev.changes = changes.slice()
    }
  }
  return { items: [...map.values()], from, to, generatedAt }
}

const stripLevel = context => String(context || "").replace(/\s*·\s*Lv\.?\d+$/i, "").trim()
/** 精炼档位：context 形如 R1 ~ R5 */
const refineLevelOf = context => {
  const match = /^R?(\d+)$/i.exec(String(context || "").trim())
  return match ? Number(match[1]) : 0
}
/** 把数字抹平，用于「只差一两个数字」的改动合并（精炼 R1~R5 常见） */
const maskNumbers = text => String(text || "").replace(/\d+(?:\.\d+)?/g, "#")
const levelOf = context => {
  const match = /·\s*Lv\.?(\d+)$/i.exec(String(context || ""))
  return match ? Number(match[1]) : 0
}

/** 数值表单元格的 key：skill.{技能ID}.{等级}.row.{行号}.{attribute|value} */
const TABLE_KEY = /^skill\.(\d+)\.(\d+)\.row\.(\d+)\.(attribute|value)$/

function blockTitleOf(section, prefix, context, lang) {
  const text = textOf(lang)
  const base = String(context || "").trim()
  if (section === "refinement") {
    const level = /^R?(\d+)$/.exec(base)
    return level ? text.refinement(Number(level[1])) : base
  }
  if (section === "setBonuses") {
    const need = /^(\d+)$/.exec(base)
    return need ? text.pieceSet(Number(need[1])) : base
  }
  return base
}

/** 枚举值转可读文案：元素 / 武器类型 / 星级 / 突破加成 / 副属性 */
function decorateValue(labelKey, value, lang) {
  const raw = String(value === undefined || value === null ? "" : value)
  if (!raw) return raw
  if (labelKey === "element") return elementLabel(raw, lang) || raw
  if (labelKey === "weaponType") return weaponLabel(raw, lang) || raw
  if (labelKey === "rarity") {
    const count = Number(raw)
    return Number.isFinite(count) && count > 0 ? "★".repeat(Math.min(count, 5)) : raw
  }
  if (labelKey === "ascensionBonusType" || labelKey === "subStatType") return fightPropLabel(raw, lang) || raw
  return raw
}

const branchOf = (section, prefix, lang) => {
  if (section !== "extras") return ""
  const table = BRANCHES[lang] || BRANCHES.zh
  return table[prefix] || ""
}

/**
 * 技能等级倍率表里的取值格式：{param1:F1P} → 41%；{param9:F1} → 25；{param12:P} → 127.8%
 * （与网站一致的常用格式，认不出的说明符退回原值）
 */
export function formatSkillValue(template, params) {
  return String(template === undefined || template === null ? "" : template)
    .replace(/\{param(\d+)(?::([^}]+))?\}/g, (whole, index, spec) => {
      const raw = Number((params || [])[Number(index) - 1])
      if (!Number.isFinite(raw)) return whole
      const key = String(spec || "").toUpperCase()
      const digits = /F(\d+)/.exec(key)
      const places = digits ? Number(digits[1]) : null
      let out
      if (key.includes("P")) out = (raw * 100).toFixed(places === null ? 1 : places) + "%"
      else if (places !== null) out = raw.toFixed(places)
      else out = String(Math.round(raw))
      return out.replace(/\.0(?=%|$|点|\/)/g, "")
    })
}

/** 从条目详情里取某个技能的等级表：{ name, levels: [{ level, rows: [{ label, value }] }] } */
function readSkillTable(detail, skillId) {
  const skills = Array.isArray(detail?.skills) ? detail.skills : []
  const skill = skills.find(one => String(one?.id) === String(skillId))
  if (!skill) return null
  const promote = isPlainObject(skill.promote) ? skill.promote : {}
  const levels = []
  for (const [key, level] of Object.entries(promote)) {
    if (!isPlainObject(level) || !Array.isArray(level.desc)) continue
    const params = Array.isArray(level.param) ? level.param : []
    const rows = []
    level.desc.forEach(line => {
      const [label, template] = String(line).split("|")
      if (!label) return
      rows.push({ label: String(label), value: template ? formatSkillValue(template, params) : "" })
    })
    levels.push({ level: Number(level.level !== undefined ? level.level : key), rows })
  }
  levels.sort((a, b) => a.level - b.level)
  return levels.length > 0 ? { name: String(skill.name || ""), levels } : null
}

const pickLevel = (table, level) =>
  table.levels.find(one => one.level === level) || table.levels[0] || { rows: [] }

const nthOfLabel = (rows, label, index) => {
  let seen = 0
  for (const row of rows) {
    if (row.label !== label) continue
    if (seen === index) return row
    seen++
  }
  return null
}

/**
 * 新旧两张技能表按「属性名 + 同名第几处」对齐，只输出真正变化的行：
 * 新增行 / 移除行 / 数值变化（任一等级不同即保留，展示 Lv.1 的数值）
 */
export function compareSkillTables(oldTable, newTable) {
  const oldRows = pickLevel(oldTable, 1).rows
  const newRows = pickLevel(newTable, 1).rows
  const labels = []
  for (const row of newRows) if (!labels.includes(row.label)) labels.push(row.label)
  for (const row of oldRows) if (!labels.includes(row.label)) labels.push(row.label)

  const out = []
  for (const label of labels) {
    const olds = oldRows.filter(row => row.label === label)
    const news = newRows.filter(row => row.label === label)
    const count = Math.max(olds.length, news.length)
    for (let index = 0; index < count; index++) {
      const before = olds[index]
      const after = news[index]
      if (before && after) {
        let differs = before.value !== after.value
        if (!differs) {
          for (const level of newTable.levels) {
            const oldRow = nthOfLabel(pickLevel(oldTable, level.level).rows, label, index)
            const newRow = nthOfLabel(level.rows, label, index)
            if (oldRow && newRow && oldRow.value !== newRow.value) {
              differs = true
              break
            }
          }
        }
        if (differs) out.push({ label, before: before.value, after: after.value })
        continue
      }
      if (after) out.push({ label, before: "", after: after.value, added: true })
      else if (before) out.push({ label, before: before.value, after: "", removed: true })
    }
  }
  return out
}

/**
 * 单个条目的改动 → 分区 / 条目 / 字段 三层结构
 * @returns { sections, rowCount, hidden, hiddenSections }
 */
function buildSections(item, { lang, hide, skillTables }) {
  const text = textOf(lang)
  const blocks = new Map()
  const order = []
  const hiddenSections = new Map()
  let rowCount = 0

  const touch = (section, prefix, context, suffix = "") => {
    const title = blockTitleOf(section, prefix, context, lang)
    const label = branchOf(section, prefix, lang)
    // 「游迹·雪霁梅香」这类标题本身已经带了分类名，不再重复标注
    const branch = label && title.indexOf(label) < 0 ? label : ""
    const key = [section, branch, title, suffix].join("|")
    let block = blocks.get(key)
    if (!block) {
      block = { section, sectionTitle: sectionLabel(section, lang) || section, title, branch, note: "", rows: [], _levels: new Map() }
      blocks.set(key, block)
      order.push(key)
    }
    return block
  }

  for (const change of item.changes) {
    if (!isPlainObject(change)) continue
    const section = String(change.section || "extras")
    const labelKey = String(change.labelKey || "")
    if (IGNORED_FIELDS.has(labelKey)) continue
    // 技能等级表由 compareSkillTables 统一处理，这里不再逐格输出
    if (labelKey === "attribute" || labelKey === "value") continue
    if (change.contextOnly) continue
    const before = String(change.before === undefined || change.before === null ? "" : change.before)
    const after = String(change.after === undefined || change.after === null ? "" : change.after)
    if (cleanRich(before) === cleanRich(after)) continue
    if (hide.has(section)) {
      hiddenSections.set(section, (hiddenSections.get(section) || 0) + 1)
      continue
    }

    const key = String(change.key || "")
    const prefix = key.split(".")[0]
    // 精炼效果：R1~R5 往往只差一两个数字，合并成一个「精炼」块，只差数字的档位并成一行
    const refinement = section === "refinement"
    const level = refinement ? refineLevelOf(change.context) : levelOf(change.context)
    const context = refinement ? "" : stripLevel(change.context)
    const block = touch(section, prefix, context)
    const mark = refinement
      ? [labelKey, maskNumbers(cleanRich(before)), maskNumbers(cleanRich(after))].join("\u0001")
      : [labelKey, cleanRich(before), cleanRich(after)].join("\u0001")
    let row = block._levels.get(mark)
    if (row) {
      if (level) row.levels.add(level)
      continue
    }
    row = {
      label: fieldLabel(labelKey, lang),
      note: "",
      refinement,
      levels: new Set(level ? [level] : []),
      before: richHtml(decorateValue(labelKey, before, lang)),
      after: richHtml(decorateValue(labelKey, after, lang))
    }
    block._levels.set(mark, row)
    block.rows.push(row)
    rowCount++
  }

  // 数值表：按属性行对齐新旧两张表（行次序会因新增行而整体错位，不能按行号硬对）
  const tables = skillTables && skillTables[item.id] ? skillTables[item.id] : null
  if (tables) {
    for (const entry of tables) {
      if (!entry.old || !entry.new) continue
      const rows = compareSkillTables(entry.old, entry.new)
      if (rows.length === 0) continue
      const block = touch("skills", "skill", entry.name, "table")
      block.note = text.tableNote
      for (const row of rows) {
        if (!row.label) continue
        block.rows.push({
          label: row.label,
          note: row.added || row.removed ? (row.added ? text.addedRow : text.removedRow) : "",
          before: row.before,
          after: row.after
        })
        rowCount++
      }
    }
  }

  const sections = []
  const byKey = new Map()
  for (const key of order) {
    const block = blocks.get(key)
    if (block.rows.length === 0) continue
    block.rows = block.rows.map(row => {
      const levels = [...(row.levels || [])].sort((a, b) => a - b)
      const span = levels.length > 0 ? text.levelNote(levels[0], levels[levels.length - 1]) : ""
      const note = row.note || (row.refinement
        ? (levels.length > 0 ? text.refineNote(levels[0], levels[levels.length - 1]) : "")
        : (levels.length > 1 ? span : ""))
      const pair = highlightPair(row.before, row.after)
      return { label: row.label, note, before: pair.before, after: pair.after }
    })
    block._levels = undefined
    const sectionKey = block.section
    let section = byKey.get(sectionKey)
    if (!section) {
      section = { key: sectionKey, label: block.sectionTitle, count: 0, blocks: [] }
      byKey.set(sectionKey, section)
      sections.push(section)
    }
    section.blocks.push({ title: block.title, branch: block.branch, note: block.note || "", rows: block.rows })
    section.count += block.rows.length
  }
  sections.sort((a, b) => {
    const left = SECTION_ORDER.indexOf(a.key)
    const right = SECTION_ORDER.indexOf(b.key)
    return (left < 0 ? 99 : left) - (right < 0 ? 99 : right)
  })

  const hidden = [...hiddenSections.entries()].map(([section, count]) => ({
    section,
    label: sectionLabel(section, lang) || section,
    count
  }))
  return { sections, rowCount, hidden }
}

// ============================================================
// 组装
// ============================================================

const STATUS_KEY = { added: "added", removed: "removed", changed: "changed" }

/** 粗略估算各行渲染高度，用于分页 */
function measureRows(rows) {
  let height = 0
  for (const row of rows) {
    const plain = text => String(text || "").replace(/<[^>]+>/g, "").replace(/&[a-z]+;/gi, " ")
    const lines = text => {
      let total = 0
      for (const line of plain(text).split("\n")) total += Math.max(1, Math.ceil(Array.from(line).length / 26))
      return total
    }
    // 行标签 24px + 单元格上下内边距 22px + 正文按 24px 行高
    height += 46 + Math.max(lines(row.before), lines(row.after)) * 24
  }
  return height
}

function itemHeight(item) {
  // 页头：普通条目约 120px，角色立绘页头约 240px
  let height = 120 + (item.splash ? 240 : 0)
  for (const section of item.sections) {
    height += 48
    for (const block of section.blocks) height += 40 + measureRows(block.rows)
  }
  if (item.hiddenOnly) height += 30
  return height
}

/**
 * 把 diff 清单整理成可直接渲染 / 落盘的对比数据
 * @param diffs          各版本的 diff JSON（按版本先后）
 * @param lang           语言
 * @param hideSections   不展示的分区
 * @param pageHeight     每页高度上限（像素）
 * @param maxPages       最多出几页（0 = 不限制）
 * @param fetchDetail    是否联网解析数值表的属性名（取值失败会退回「第 N 行」）
 */
export async function buildComparison(diffs, {
  lang = "zh",
  hideSections = DEFAULT_HIDE_SECTIONS,
  pageHeight = DEFAULT_PAGE_HEIGHT,
  maxPages = 0,
  fetchDetail = true
} = {}) {
  const text = textOf(lang)
  const hide = new Set(Array.isArray(hideSections) ? hideSections : DEFAULT_HIDE_SECTIONS)
  const { items: rawItems, from, to, generatedAt } = collectItems(diffs)

  // 数值表：取新旧两个版本的详情，按属性名对齐（详情拉不到就跳过数值表）
  const skillTables = {}
  const tableJobs = []
  for (const item of rawItems) {
    const ids = new Set()
    for (const change of item.changes) {
      const match = isPlainObject(change) ? TABLE_KEY.exec(String(change.key || "")) : null
      if (match) ids.add(match[1])
    }
    if (ids.size > 0) tableJobs.push({ item, ids: [...ids] })
  }
  if (fetchDetail && tableJobs.length > 0) {
    await Promise.all(tableJobs.map(async ({ item, ids }) => {
      const [oldDetail, newDetail] = await Promise.all([
        from ? getDetail(item.entity, item.id, from, lang).catch(() => null) : Promise.resolve(null),
        getDetail(item.entity, item.id, to, lang).catch(() => null)
      ])
      const entries = []
      for (const skillId of ids) {
        const oldTable = readSkillTable(oldDetail, skillId)
        const newTable = readSkillTable(newDetail, skillId)
        if (!oldTable || !newTable) continue
        entries.push({ name: newTable.name || oldTable.name, old: oldTable, new: newTable })
      }
      if (entries.length > 0) skillTables[item.id] = entries
    }))
  }

  const items = []
  for (const item of rawItems) {
    const built = buildSections(item, { lang, hide, skillTables })
    const counts = []
    for (const section of built.sections) {
      counts.push(section.label + "×" + section.count)
    }
    const hiddenText = built.hidden.map(one => one.label + "×" + one.count).join("、")
    items.push({
      entity: item.entity,
      entityLabel: entityLabel(item.entity, lang),
      id: item.id,
      name: item.name,
      icon: iconUrl(item.icon),
      // 有调整的角色用祈愿立绘做页头大图（头像图标换成立绘）
      splash: item.entity === "character"
        ? iconUrl(String(item.icon || "").startsWith("UI_AvatarIcon_")
          ? String(item.icon).replace("UI_AvatarIcon_", "UI_Gacha_AvatarImg_")
          : item.icon)
        : "",
      isCharacter: item.entity === "character",
      stars: stars(item.rarity),
      status: STATUS_KEY[item.status] || "changed",
      statusLabel: text[STATUS_KEY[item.status] || "changed"],
      changeCount: built.rowCount,
      countText: text.changeCount(built.rowCount),
      brief: counts.slice(0, 4).join("、") || (hiddenText ? "" : text.nothing),
      hiddenOnly: built.rowCount === 0 && built.hidden.length > 0,
      hiddenText: built.hiddenOnly ? text.hiddenNote(hiddenText) : (hiddenText ? text.hiddenNote(hiddenText) : ""),
      nothing: built.rowCount === 0 && built.hidden.length === 0,
      nothingText: built.rowCount === 0 && built.hidden.length === 0 ? text.nothing : "",
      sections: built.sections
    })
  }

  // 排序：分类 → 有可见改动的在前（改动多的靠前）→ 只剩隐藏分区的条目垫底
  const entityRank = entity => {
    const index = ENTITY_ORDER.indexOf(entity)
    return index < 0 ? 99 : index
  }
  items.sort((a, b) => {
    const byEntity = entityRank(a.entity) - entityRank(b.entity)
    if (byEntity !== 0) return byEntity
    const byEmpty = Number(a.changeCount === 0) - Number(b.changeCount === 0)
    if (byEmpty !== 0) return byEmpty
    return b.changeCount - a.changeCount
  })

  const addedCount = items.filter(item => item.status === "added").length
  const removedCount = items.filter(item => item.status === "removed").length
  const changedCount = items.length - addedCount - removedCount
  const total = items.length

  // 总览页 + 每组条目一页（超高就换页）
  const pages = []
  const overview = {
    index: 1,
    kind: "overview",
    title: text.title(from, to),
    subtitle: text.totalItems(total) + " · " + text.entityCounts(addedCount, changedCount) + " · " + text.overviewSub,
    total,
    addedCount,
    changedCount,
    rows: ENTITY_ORDER.filter(entity => items.some(item => item.entity === entity)).map(entity => ({
      entity,
      entityLabel: entityLabel(entity, lang),
      items: items.filter(item => item.entity === entity).map(item => ({
        name: item.name,
        stars: item.stars,
        icon: item.icon,
        statusLabel: item.statusLabel,
        status: item.status,
        brief: item.brief || item.hiddenText || item.nothingText,
        changeCount: item.changeCount,
        hiddenOnly: item.hiddenOnly,
        nothing: item.nothing
      }))
    }))
  }
  pages.push(overview)

  let current = null
  let used = 0
  const limit = Math.max(1200, Number(pageHeight) || DEFAULT_PAGE_HEIGHT)
  for (const item of items) {
    // 新增条目的旧版本是空的，详情图已完整展示，不再出对比页
    if (item.changeCount === 0 || item.status === "added") continue
    const height = itemHeight(item)
    if (!current || used + height > limit) {
      current = {
        index: pages.length + 1,
        kind: "items",
        title: text.title(from, to),
        subtitle: text.totalItems(total) + " · " + text.entityCounts(addedCount, changedCount),
        total,
        addedCount,
        changedCount,
        items: []
      }
      pages.push(current)
      used = 120
    }
    current.items.push(item)
    used += height
  }

  const cap = Number(maxPages) > 0 ? Math.min(Number(maxPages), HARD_MAX_PAGES) : HARD_MAX_PAGES
  if (pages.length > cap) {
    const dropped = pages.length - cap
    pages.length = cap
    pages[cap - 1].overflow = text.morePages(dropped)
  }
  pages.forEach((page, index) => {
    page.index = index + 1
    page.totalPages = pages.length
  })

  const labels = {
    old: text.oldSide(from),
    new: text.newSide(to),
    overview: text.overview,
    totalItems: text.totalItems(total),
    entityCounts: text.entityCounts(addedCount, changedCount),
    footer: text.footer
  }

  return {
    from,
    to,
    generatedAt: generatedAt ? formatTime(generatedAt) : "",
    lang,
    total,
    addedCount,
    changedCount,
    removedCount,
    hiddenOnlyCount: items.filter(item => item.hiddenOnly).length,
    labels,
    pages,
    items
  }
}

// ============================================================
// 配置 → 对比数据
// ============================================================

/** 配置里的「隐藏分区」：语音 / 故事默认隐藏，diffIgnoreSections 里的自定义分区一并隐藏 */
export function resolveHideSections(cfg) {
  const out = new Set(Array.isArray(cfg?.diffIgnoreSections) ? cfg.diffIgnoreSections : [])
  if (cfg?.diffSkipQuotes !== false) out.add("quotes")
  if (cfg?.diffSkipStories !== false) out.add("stories")
  return [...out]
}

/** 按插件配置构建对比数据（推送与 #查看最新更新 共用） */
export function buildDiffForConfig(diffs, cfg) {
  return buildComparison(diffs, {
    lang: cfg?.language === "en" ? "en" : "zh",
    hideSections: resolveHideSections(cfg),
    pageHeight: Number(cfg?.diffPageHeight) || DEFAULT_PAGE_HEIGHT,
    maxPages: Number(cfg?.diffMaxPages) || 0
  })
}

// ============================================================
// 文字兜底
// ============================================================

/** 取条目里第一处改动的「旧 → 新」摘要，给文字兜底用 */
function firstRowSample(item) {
  const plain = html => String(html || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()
  for (const section of item.sections || []) {
    for (const block of section.blocks || []) {
      for (const row of block.rows || []) {
        const before = plain(row.before)
        const after = plain(row.after)
        const head = [block.title, row.label].filter(Boolean).join("·")
        return head + "：" + (before ? "「" + truncate(before, 24) + "」→" : "") + "「" + truncate(after, 36) + "」"
      }
    }
  }
  return ""
}

/**
 * 渲染不可用时的文字版：先给条目清单与改动规模，再挑改动最大的几条给旧 → 新摘要
 */
export function renderComparisonText(comparison, { lang = "zh", maxItems = 6, limit = 1600 } = {}) {
  if (!comparison || !Array.isArray(comparison.items) || comparison.items.length === 0) return ""
  const text = textOf(lang)
  const lines = []
  lines.push(text.title(comparison.from, comparison.to) + "（" + comparison.labels.totalItems + "，" + comparison.labels.entityCounts + "）")

  // 同名条目（旅行者 / 奇偶的各形态）合并计数，避免清单里刷出一排同名项
  const merged = []
  const seen = new Map()
  for (const item of comparison.items) {
    if (item.changeCount === 0) continue
    const key = item.entity + "|" + item.name
    const hit = seen.get(key)
    if (hit) {
      hit.count++
      continue
    }
    const entry = { ...item, count: 1 }
    seen.set(key, entry)
    merged.push(entry)
  }
  for (const item of merged.slice(0, maxItems)) {
    const head = "· " + item.entityLabel + "·" + item.name + (item.count > 1 ? "×" + item.count : "") +
      "（" + text.changeCount(item.changeCount) + "）"
    const sample = firstRowSample(item)
    lines.push(sample ? head + "：" + sample : head)
  }
  if (merged.length > maxItems) {
    lines.push("…另有 " + (merged.length - maxItems) + " 项改动，详见对比图")
  }
  const hiddenOnly = comparison.items.filter(item => item.hiddenOnly)
  if (hiddenOnly.length > 0) {
    lines.push(hiddenOnly.map(item => item.name).join("、") + "：" + text.hiddenOnly)
  }
  const budget = []
  let used = 0
  for (const line of lines) {
    if (used + line.length > limit) break
    budget.push(line)
    used += line.length
  }
  return budget.join("\n")
}

