/**
 * 文本工具：枚举标签、富文本清洗、markdown 安全处理、时间格式化
 *
 * 标签表沿用 gi.nanoka.cc 页面自身的显示文案，保证推送内容与网站一致。
 * 未在表内出现的枚举值会退化为「去掉前缀、下划线转空格」的可读形式。
 */

// ============================================================
// 标签表
// ============================================================
const LABELS = {
  zh: {
    entity: { character: "角色", weapon: "武器", artifact: "圣遗物" },
    entityPlural: { character: "角色", weapon: "武器", artifact: "圣遗物" },
    status: { added: "新增", removed: "移除", changed: "变更" },
    section: {
      profile: "资料",
      stats: "属性",
      skills: "技能",
      passives: "固有天赋",
      constellations: "命之座",
      linkedTerms: "规则术语",
      extras: "相关内容",
      stories: "故事",
      quotes: "语音",
      refinement: "精炼",
      setBonuses: "套装效果",
      parts: "圣遗物部件"
    },
    elements: {
      Pyro: "火", Hydro: "水", Anemo: "风", Electro: "雷",
      Dendro: "草", Cryo: "冰", Geo: "岩", None: "无"
    },
    weapons: {
      WEAPON_SWORD_ONE_HAND: "单手剑",
      WEAPON_CATALYST: "法器",
      WEAPON_CLAYMORE: "双手剑",
      WEAPON_BOW: "弓",
      WEAPON_POLE: "长柄武器",
      WEAPON_CROSSBOW: "弩",
      ITEM_TPS_WEAPON: "特殊道具"
    },
    fightProp: {
      FIGHT_PROP_CRITICAL: "暴击率",
      FIGHT_PROP_CRITICAL_HURT: "暴击伤害",
      FIGHT_PROP_ATTACK_PERCENT: "攻击力%",
      FIGHT_PROP_DEFENSE_PERCENT: "防御力%",
      FIGHT_PROP_HP_PERCENT: "生命值%",
      FIGHT_PROP_CHARGE_EFFICIENCY: "元素充能效率",
      FIGHT_PROP_ELEMENT_MASTERY: "元素精通",
      FIGHT_PROP_HEAL_ADD: "治疗加成",
      FIGHT_PROP_PHYSICAL_ADD_HURT: "物理伤害加成",
      FIGHT_PROP_FIRE_ADD_HURT: "火元素伤害加成",
      FIGHT_PROP_WATER_ADD_HURT: "水元素伤害加成",
      FIGHT_PROP_ELEC_ADD_HURT: "雷元素伤害加成",
      FIGHT_PROP_ICE_ADD_HURT: "冰元素伤害加成",
      FIGHT_PROP_WIND_ADD_HURT: "风元素伤害加成",
      FIGHT_PROP_ROCK_ADD_HURT: "岩元素伤害加成",
      FIGHT_PROP_GRASS_ADD_HURT: "草元素伤害加成"
    },
    betaSuffix: "测试服",
    liveSuffix: "正式服"
  },
  en: {
    entity: { character: "Character", weapon: "Weapon", artifact: "Artifact" },
    entityPlural: { character: "Characters", weapon: "Weapons", artifact: "Artifacts" },
    status: { added: "Added", removed: "Removed", changed: "Changed" },
    section: {
      profile: "Profile",
      stats: "Stats",
      skills: "Talents",
      passives: "Passive Talents",
      constellations: "Constellations",
      linkedTerms: "Terms",
      extras: "Extras",
      stories: "Stories",
      quotes: "Voice Lines",
      refinement: "Refinement",
      setBonuses: "Set Bonuses",
      parts: "Pieces"
    },
    elements: {
      Pyro: "Pyro", Hydro: "Hydro", Anemo: "Anemo", Electro: "Electro",
      Dendro: "Dendro", Cryo: "Cryo", Geo: "Geo", None: "None"
    },
    weapons: {
      WEAPON_SWORD_ONE_HAND: "Sword",
      WEAPON_CATALYST: "Catalyst",
      WEAPON_CLAYMORE: "Claymore",
      WEAPON_BOW: "Bow",
      WEAPON_POLE: "Polearm",
      WEAPON_CROSSBOW: "Crossbow",
      ITEM_TPS_WEAPON: "TPS"
    },
    fightProp: {
      FIGHT_PROP_CRITICAL: "CRIT Rate",
      FIGHT_PROP_CRITICAL_HURT: "CRIT DMG",
      FIGHT_PROP_ATTACK_PERCENT: "ATK%",
      FIGHT_PROP_DEFENSE_PERCENT: "DEF%",
      FIGHT_PROP_HP_PERCENT: "HP%",
      FIGHT_PROP_CHARGE_EFFICIENCY: "Energy Recharge",
      FIGHT_PROP_ELEMENT_MASTERY: "Elemental Mastery",
      FIGHT_PROP_HEAL_ADD: "Healing Bonus",
      FIGHT_PROP_PHYSICAL_ADD_HURT: "Physical DMG Bonus",
      FIGHT_PROP_FIRE_ADD_HURT: "Pyro DMG Bonus",
      FIGHT_PROP_WATER_ADD_HURT: "Hydro DMG Bonus",
      FIGHT_PROP_ELEC_ADD_HURT: "Electro DMG Bonus",
      FIGHT_PROP_ICE_ADD_HURT: "Cryo DMG Bonus",
      FIGHT_PROP_WIND_ADD_HURT: "Anemo DMG Bonus",
      FIGHT_PROP_ROCK_ADD_HURT: "Geo DMG Bonus",
      FIGHT_PROP_GRASS_ADD_HURT: "Dendro DMG Bonus"
    },
    betaSuffix: "Beta",
    liveSuffix: "Live"
  }
}

/** 角色稀有度枚举 → 星级（与站点一致：ORANGE_SP 同为 5 星） */
const QUALITY = { QUALITY_ORANGE: 5, QUALITY_ORANGE_SP: 5, QUALITY_PURPLE: 4 }

const MD_REPLACEMENT = {
  "*": "＊", "_": "＿", "`": "´", "~": "～", "@": "＠", "<": "＜", ">": "＞"
}

/** 行首会被 markdown 当成块级语法的写法：标题 / 引用 / 列表 / 分割线 */
const BLOCK_MARKER = /^\s*(#{1,6}\s|>|[-+*]\s|(\d+[.)]\s)|-{3,})/

// ============================================================
// 多语言名称
// ============================================================

/** 取多语言名称：优先指定语言，依次回退中 / 英 / 日 / 韩，最后回退 fallback */
export function pickName(item, lang, fallback = "") {
  if (!item || typeof item !== "object") return fallback
  for (const key of [lang, "zh", "en", "ja", "ko"]) {
    const value = item[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return fallback
}

/** 圣遗物套装名：藏在 set 的第一项里（artifact.json 条目没有顶层 zh/en） */
export function artifactName(item, lang, fallback = "") {
  const first = Object.values(item?.set || {})[0]
  return pickName(first?.name, lang, fallback)
}

/** 条目显示名（按分类取） */
export function entryName(entity, item, lang, fallback = "") {
  if (!item || typeof item !== "object") return fallback
  return entity === "artifact" ? artifactName(item, lang, fallback) : pickName(item, lang, fallback)
}

// ============================================================
// 枚举标签
// ============================================================

/** 把枚举键转成可读文本；表里没有时退化为「去前缀 + 空格」 */
export function label(table, value, lang) {
  if (value === undefined || value === null || value === "") return ""
  const text = String(value)
  const dict = LABELS[lang]?.[table] || LABELS.zh[table] || {}
  if (dict[text] !== undefined) return dict[text]
  return text
    .replace(/^(FIGHT_PROP|WEAPON|QUALITY|ASSOC_TYPE|GROW_CURVE)_/, "")
    .replace(/_/g, " ")
    .trim()
}

export const entityLabel = (entity, lang) => label("entity", entity, lang)
/** 分类名的复数形式，用于「新增角色 / New Characters」这类小节标题 */
export const entityLabelPlural = (entity, lang) => label("entityPlural", entity, lang)
export const statusLabel = (status, lang) => label("status", status, lang)
export const sectionLabel = (section, lang) => label("section", section, lang)
export const elementLabel = (element, lang) => label("elements", element, lang)
export const weaponLabel = (type, lang) => label("weapons", type, lang)
export const fightPropLabel = (prop, lang) => label("fightProp", prop, lang)
export const versionTag = (isBeta, lang) =>
  LABELS[lang]?.[isBeta ? "betaSuffix" : "liveSuffix"] || (isBeta ? "测试服" : "正式服")

/** 角色稀有度：QUALITY_* 枚举 / 数字 / 数组（圣遗物取最高档）→ 星级数字，未知返回 0 */
export function rarityOf(rarity) {
  if (Array.isArray(rarity)) return rarity.length ? Math.max(...rarity.map(Number).filter(Number.isFinite)) : 0
  if (typeof rarity === "string") return QUALITY[rarity] || 0
  const num = Number(rarity)
  return Number.isFinite(num) ? num : 0
}

/** 星级转 ★ 字符串，最多 5 颗 */
export function stars(rarity) {
  const count = Math.min(Math.max(Math.round(rarityOf(rarity)), 0), 5)
  return count > 0 ? "★".repeat(count) : ""
}

// ============================================================
// 富文本清洗
// ============================================================

/** 游戏色 #FFD780FF（RRGGBBAA）→ 网页色 #ffd780 */
const argbToCss = color => {
  const hex = String(color).replace(/[#"']/g, "")
  const rgb = hex.slice(0, 6).padEnd(6, "0")
  return `#${rgb.toLowerCase()}`
}

/**
 * 富文本 → 安全 HTML 子集（span[color] / strong / b / em / i / br），
 * 供详情图渲染：游戏关键词色直接保留显示，数值外的标签全部剥除。
 */
export function richHtml(text) {
  if (text === undefined || text === null) return ""
  return String(text)
    // 游戏专用标记
    .replace(/\{LINK#[^}]*\}/g, "")
    .replace(/\{\/LINK\}/g, "")
    .replace(/<color=([^>]+)>/gi, (_, color) => `<span style="color:${argbToCss(color)}">`)
    .replace(/<\/color>/gi, "</span>")
    .replace(/<br\s*\/?>/gi, "\n")
    // 游戏数据里常见的「字面量 \n」（反斜杠 + n 字符）转成真实换行
    .replace(/\\r\\n|\\n|\\r/g, "\n")
    // 白名单以外的标签（img/a/script/style…）整体剥除
    .replace(/<(?!\/?(span|strong|b|em|i)\b)[^>]+>/gi, "")
    // span 只保留 color 样式，其余属性剥除
    .replace(/<span\b[^>]*>/gi, tag => {
      const color = tag.match(/color\s*:\s*(#[0-9A-Fa-f]{3,8})/i)
      return color ? `<span style="color:${argbToCss(color[1])}">` : "<span>"
    })
    .replace(/<(strong|b|em|i)\b[^>]*>/gi, "<$1>")
    // 残余的孤立尖括号转义，避免破坏页面结构
    .replace(/<(?=[^/a-zA-Z!])/g, "&lt;")
    .replace(/\r/g, "")
    .replace(/\n/g, "<br>")
    .trim()
}

/** 富文本 → 纯文本（剥掉全部标签），用于文字消息与长度统计 */
export function cleanRich(text) {
  if (text === undefined || text === null) return ""
  return richHtml(text)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<span style="color:[^"]*">/g, "")
    .replace(/<\/?(span|strong|b|em|i)>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

// ============================================================
// markdown 安全
// ============================================================

/**
 * 让动态文本（名称、描述等来自 CDN 的内容）在「原生 markdown」与纯文本下
 * 都不会被当成语法。QQBot 默认用原生 markdown 发群消息且不做转义，
 * 所以这里直接替换成视觉相近的全角字符，而不是加反斜杠
 * （反斜杠在纯文本适配器上会原样显示）。
 */
export function mdSafe(text) {
  return String(text ?? "")
    .replace(/\]\(/g, "]（")
    .replace(/[*_`~@<>]/g, char => MD_REPLACEMENT[char])
}

/** 保证一行不会以 markdown 块级标记开头（标题 / 引用 / 列表 / 分割线） */
export function mdSafeLine(line) {
  const text = mdSafe(line)
  return BLOCK_MARKER.test(text) ? ` ${text}` : text
}

// ============================================================
// 通用格式化
// ============================================================

/** 截断文本，超出部分用 tail 代替 */
export function truncate(text, max = 200, tail = "…") {
  const str = String(text ?? "")
  const chars = Array.from(str)
  return chars.length > max ? `${chars.slice(0, max).join("")}${tail}` : str
}

/** 本地时间 YYYY-MM-DD HH:mm（可选秒） */
export function formatTime(input, { seconds = false } = {}) {
  const date = new Date(input)
  if (Number.isNaN(date.getTime())) return ""
  const pad = num => String(num).padStart(2, "0")
  const base = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`
  return seconds ? `${base}:${pad(date.getSeconds())}` : base
}

/** 相对时间描述（刚刚 / N 分钟前 / …），超过 7 天直接给绝对时间 */
export function formatAgo(input, now = Date.now()) {
  const time = new Date(input).getTime()
  if (!Number.isFinite(time)) return "从未"
  const diff = Math.max(0, now - time)
  if (diff < 60 * 1000) return "刚刚"
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`
  if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)} 小时前`
  if (diff < 7 * 24 * 60 * 60 * 1000) return `${Math.floor(diff / 86400000)} 天前`
  return formatTime(time)
}

/** 实装日期："1970-01-01" 是站点对未实装角色的占位 */
export function releaseText(release, lang) {
  const text = String(release || "")
  if (!text || text.startsWith("1970")) return lang === "en" ? "Not yet released" : "未实装"
  return text.slice(0, 10)
}

/** 副属性数值：百分比类保留 1 位小数，其余取整 */
export function formatStatValue(value, propType) {
  const num = Number(value)
  if (!Number.isFinite(num)) return ""
  if (/(PERCENT|CHARGE_EFFICIENCY|CRITICAL|CRITICAL_HURT|ADD|BONUS)$/.test(String(propType))) {
    return `${parseFloat((num * 100).toFixed(1))}%`
  }
  return String(Math.round(num))
}
