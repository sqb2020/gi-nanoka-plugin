/**
 * 详情数据构建
 *
 * 把「新增了什么 / 改动了什么」从计数变成具体内容：
 *   · 新增角色 → 称号 / 所属 / 90 级面板 / 天赋 / 固有天赋 / 命之座（含完整描述与图标）
 *   · 新增武器 → 图标 / 满级面板 / 精炼 1~5 全部效果
 *   · 新增圣遗物 → 套装效果 + 部件（含图标）
 *   · 版本调整 → 从 diff 清单挑选具体的「改前 → 改后」条目
 *
 * 描述文本走 richHtml（安全白名单，保留游戏关键词色），渲染模板用 {{@}} 输出；
 * renderDetailText 是渲染不可用时的纯文字兜底（cleanRich + 截断）。
 */
import { renderComparisonText } from "./Compare.js"
import { ENTITIES, getDetail } from "./NanokaApi.js"
import { isPlainObject } from "./Storage.js"
import {
  cleanRich,
  elementLabel,
  entityLabel,
  entityLabelPlural,
  entryName,
  fightPropLabel,
  formatTime,
  mdSafe,
  releaseText,
  richHtml,
  sectionLabel,
  stars,
  truncate,
  weaponLabel
} from "./Text.js"

/** 详情抓取上限（防止一次推送拉几十个详情把节奏拖垮） */
const DETAIL_LIMITS = { character: 4, weapon: 4, artifact: 4 }
/** 每个角色最多展示的天赋 / 固有天赋 / 命之座条数 */
const MAX_SKILLS = 4
const MAX_PASSIVES = 5
const MAX_CONSTELLATIONS = 6
/** 版本调整：每个条目最多展示几处改动、最多展示几个条目 */
const MAX_CHANGES_PER_ITEM = 8
const MAX_CHANGED_ITEMS = 12
/** 文字兜底的长度预算 */
const DETAIL_TEXT_LIMIT = 1600
/** 单侧改动文本的展示上限（完整描述过长时仍收口） */
const CHANGE_HTML_LIMIT = 420
/** 文字兜底里单侧改动的截断长度 */
const CHANGE_TEXT_LIMIT = 70

/** 忽略的改动字段：图片 / 立绘 / 图标名变化对群友没有阅读价值 */
const IGNORED_FIELDS = new Set(["image", "artwork", "icon", "releaseDate"])

/** diff 里 labelKey 的常用中文（沿用站点展示文案） */
const FIELD_LABELS = {
  zh: {
    name: "名称", description: "描述", element: "元素", weaponType: "武器类型",
    rarity: "星级", releaseDate: "上线日期", title: "称号", constellation: "命之座",
    birthday: "生日", region: "所属",
    hp: "基础生命值", atk: "基础攻击力", def: "基础防御力",
    elementalMastery: "元素精通", skillName: "技能名称", attribute: "属性项",
    value: "数值", effect: "效果", text: "正文", unlockCondition: "解锁条件",
    baseAtk: "基础攻击力", subStatType: "副属性", subStat: "副属性数值",
    setEffect: "套装效果", desc: "描述"
  },
  en: {
    name: "Name", description: "Description", element: "Element", weaponType: "Weapon Type",
    rarity: "Rarity", releaseDate: "Release", title: "Title", constellation: "Constellation",
    birthday: "Birthday", region: "Region",
    hp: "Base HP", atk: "Base ATK", def: "Base DEF",
    elementalMastery: "Elemental Mastery", skillName: "Skill Name", attribute: "Attribute",
    value: "Value", effect: "Effect", text: "Text", unlockCondition: "Unlock Condition",
    baseAtk: "Base ATK", subStatType: "Sub Stat", subStat: "Sub Stat Value",
    setEffect: "Set Effect", desc: "Description"
  }
}

const T = {
  zh: {
    detailTitle: (from, to) => `nanoka 测试服详情 ${from} → ${to}`,
    newTitle: entity => `新增${entityLabelPlural(entity, "zh")}`,
    changedTitle: "版本调整明细",
    skills: "天赋", passives: "固有天赋", constellations: "命之座",
    skillTypes: ["普通攻击", "元素战技", "元素爆发", "特殊技能"],
    talent: "天赋",
    refine: r => `精炼 ${r}`,
    panel: "90 级面板", panelHp: "生命", panelAtk: "攻击", panelDef: "防御",
    panelCrit: "暴击", panelCritDmg: "暴伤",
    more: count => `另有 ${count} 处改动`,
    moreItems: count => `另有 ${count} 个条目有调整`,
    statOnly: "属性数值调整",
    pieces: "部件", title: "称号", region: "所属", constellationOf: "命座名",
    released: "实装", baseAtk: "基础攻击力", level: lv => `${lv} 级`,
    normalAttack: "普通攻击", elementalSkill: "元素战技", elementalBurst: "元素爆发",
    ascension: "养成材料（突破）", talentMats: "天赋培养材料", namecard: "名 片"
  },
  en: {
    detailTitle: (from, to) => `nanoka Beta Details ${from} → ${to}`,
    newTitle: entity => `New ${entityLabelPlural(entity, "en")}`,
    changedTitle: "Change Details",
    skills: "Talents", passives: "Passives", constellations: "Constellations",
    skillTypes: ["Normal Attack", "Elemental Skill", "Elemental Burst", "Special Skill"],
    talent: "Talent",
    refine: r => `R${r}`,
    panel: "Lv.90 Panel", panelHp: "HP", panelAtk: "ATK", panelDef: "DEF",
    panelCrit: "CRIT", panelCritDmg: "CRIT DMG",
    more: count => `${count} more changes`,
    moreItems: count => `${count} more changed items`,
    statOnly: "stat adjustments",
    pieces: "Pieces", title: "Title", region: "Region", constellationOf: "Constellation",
    released: "Released", baseAtk: "Base ATK", level: lv => `Lv.${lv}`,
    normalAttack: "Normal Attack", elementalSkill: "Elemental Skill", elementalBurst: "Elemental Burst",
    ascension: "Ascension Materials", talentMats: "Talent Materials", namecard: "Namecard"
  }
}

const iconUrl = icon => icon ? `https://static.nanoka.cc/assets/gi/${icon}.webp` : ""

/** 元素 → 主题色（参考游戏元素色） */
const ELEMENT_COLORS = {
  Pyro: "#ef7938", Hydro: "#4cc2f1", Anemo: "#74c2a8", Electro: "#af8ec5",
  Dendro: "#9ac35f", Cryo: "#5fd1f3", Geo: "#c7a25a", None: "#a8a8a8"
}

/** 名字（多语言 + mdSafe + 截断） */
const nameOf = (entity, item, lang, id) => mdSafe(entryName(entity, item, lang, id))

/** 天赋类型：从图标名推断（Skill_A=普攻 / Skill_S=元素战技 / Skill_E=元素爆发），推不出按顺序兜底 */
function skillKind(one, index, lang) {
  const icon = String(one?.icon || "")
  const text = T[lang]
  if (icon.startsWith("Skill_A")) return text.normalAttack
  if (icon.startsWith("Skill_S")) return text.elementalSkill
  if (icon.startsWith("Skill_E")) return text.elementalBurst
  return text.skillTypes[index] || text.talent
}

/** 角色 90 级面板（白值 × 90 级成长系数；突破加成因属性而异，不并入） */
function characterPanel(detail) {
  const panel = {}
  for (const key of ["hp", "atk", "def"]) {
    const mod = detail?.stats_modifier?.[key]
    const base = detail?.[`base_${key}`]
    if (base !== undefined && mod?.levels?.["90"] !== undefined) {
      panel[key] = Math.round(Number(base) * Number(mod.levels["90"]) * 10) / 10
    }
  }
  return panel
}

// ============================================================
// 新增条目详情
// ============================================================

/** 单个角色的详情（天赋 / 固有天赋 / 命之座），detail JSON 取不到时给简版 */
async function buildCharacterDetail(entry, lang, version) {
  const zh = lang !== "en"
  const { id, item } = entry
  const detail = await getDetail("character", id, version, lang).catch(() => null)
  const info = detail?.chara_info || {}
  const desc = cleanRich(item.desc || detail?.desc)

  const icon = String(item.icon || "")
  const splash = iconUrl(icon.replace(/^UI_AvatarIcon_/, "UI_Gacha_AvatarImg_"))

  const listDesc = (list, limit, kindPrefix) =>
    (Array.isArray(list) ? list : []).slice(0, limit).map((one, index) => ({
      name: mdSafe(cleanRich(one?.name) || (zh ? "未公开" : "TBD")),
      desc: richHtml(one?.desc),
      icon: iconUrl(one?.icon),
      kind: kindPrefix === "skill" ? skillKind(one, index, lang) : ""
    })).filter(one => one.desc)

  // 养成材料：材料图标按 id 推断（assets/gi/UI_ItemIcon_{id}.webp），缺图 onerror 隐藏
  const matOf = mat => ({
    name: mdSafe(cleanRich(mat?.name) || String(mat?.id || "")),
    count: mat?.count,
    icon: mat?.id ? iconUrl(`UI_ItemIcon_${mat.id}`) : ""
  })
  const ascensions = (Array.isArray(detail?.materials?.ascensions) ? detail.materials.ascensions : [])
    .map(stage => ({
      cost: stage?.cost,
      mats: (Array.isArray(stage?.mats) ? stage.mats : []).map(matOf).filter(one => one.name)
    }))
    .filter(stage => stage.mats.length > 0)
  // 天赋材料：各阶段扁平去重（同名取首次数量），取前 4 个
  const talentSeen = new Set()
  const talentMats = []
  for (const group of Array.isArray(detail?.materials?.talents) ? detail.materials.talents : []) {
    for (const mat of Array.isArray(group) ? group : []) {
      if (!mat?.name || talentSeen.has(mat.name)) continue
      talentSeen.add(mat.name)
      talentMats.push(matOf(mat))
      if (talentMats.length >= 4) break
    }
    if (talentMats.length >= 4) break
  }

  return {
    kind: "character",
    id,
    name: nameOf("character", item, lang, id),
    stars: stars(item.rank),
    element: elementLabel(item.element, lang),
    elementColor: ELEMENT_COLORS[String(item.element)] || "#a8a8a8",
    weaponType: weaponLabel(item.weapon, lang),
    icon: iconUrl(icon),
    splash: splash !== iconUrl(icon) ? splash : "",
    namecard: iconUrl(info.namecard?.icon),
    title: mdSafe(info.title || ""),
    region: mdSafe(info.native || ""),
    constellation: mdSafe(info.constellation || ""),
    birthday: Array.isArray(info.birth) && info.birth.length === 2 && info.birth[0] > 0
      ? (zh ? `${info.birth[0]}月${info.birth[1]}日` : `${info.birth[0]}/${info.birth[1]}`)
      : "",
    released: releaseText(item.release, lang),
    desc: mdSafe(desc).replace(/\n+/g, " ").trim(),
    panel: characterPanel(detail),
    crit: detail?.crit_rate !== undefined
      ? { rate: `${Math.round(Number(detail.crit_rate) * 1000) / 10}%`, dmg: `${Math.round(Number(detail.crit_dmg) * 1000) / 10}%` }
      : null,
    skills: listDesc(detail?.skills, MAX_SKILLS, "skill"),
    passives: listDesc(detail?.passives, MAX_PASSIVES, "passive"),
    constellations: listDesc(detail?.constellations, MAX_CONSTELLATIONS, "constellation"),
    ascensions,
    talentMats
  }
}

/** 武器详情：图标 / 满级面板 / 精炼 1~5 全部效果 */
async function buildWeaponDetail(entry, lang, version) {
  const zh = lang !== "en"
  const { id, item } = entry
  const detail = await getDetail("weapon", id, version, lang).catch(() => null)
  const refinement = detail?.refinement || {}
  const refinements = [1, 2, 3, 4, 5].map(level => {
    const one = refinement[level]
    if (!one) return null
    return {
      label: T[lang].refine(level),
      name: mdSafe(cleanRich(one.name)),
      desc: richHtml(one.desc)
    }
  }).filter(Boolean)
  const r1 = refinements[0] || null
  const r5 = refinements.at(-1) || null
  return {
    kind: "weapon",
    id,
    name: nameOf("weapon", item, lang, id),
    stars: stars(item.rank),
    weaponType: weaponLabel(item.type, lang),
    sub: fightPropLabel(item.sub, lang),
    atk: item.atk || "",
    icon: iconUrl(item.icon),
    desc: mdSafe(cleanRich(item.desc)).slice(0, 200),
    refinements,
    r1,
    r5
  }
}

/** 圣遗物详情：套装效果 + 部件（含图标） */
async function buildArtifactDetail(entry, lang, version) {
  const { id, item } = entry
  const detail = await getDetail("artifact", id, version, lang).catch(() => null)
  // 详情取不到时退回清单里的套装效果（desc 是多语言对象，取展示语言）
  const pickDesc = value => (value && typeof value === "object" ? (value[lang] || value.zh || value.en) : value)
  const affixes = Array.isArray(detail?.affix) && detail.affix.length > 0
    ? detail.affix
    : Object.values(item.set || {})
  // 套装件数在详情顶层 need（[2,4]），与 affix 按序对应；清单 fallback 用常见的 2/4 件
  const needs = Array.isArray(detail?.need) ? detail.need : [2, 4]
  const bonuses = affixes.map((affix, index) => ({
    need: needs[index] ?? null,
    desc: richHtml(pickDesc(affix.desc))
  })).filter(one => one.desc)
  const parts = detail?.parts || {}
  return {
    kind: "artifact",
    id,
    name: nameOf("artifact", item, lang, id),
    stars: stars(item.rank),
    icon: iconUrl(item.icon),
    bonuses,
    pieces: Object.values(parts).map(part => ({
      name: mdSafe(cleanRich(part?.name)),
      icon: iconUrl(part?.icon)
    })).filter(one => one.name)
  }
}

/**
 * 抓取新增条目的详情
 * @param newItems { [entity]: [{ id, item }] }（Detector 的本地快照判定）
 * @returns { characters, weapons, artifacts, fetched }（fetched 是否抓到了任何详情）
 */
export async function buildNewDetails(newItems, lang = "zh", version) {
  const out = { characters: [], weapons: [], artifacts: [], fetched: false }
  if (!isPlainObject(newItems)) return out

  const jobs = []
  for (const entity of ENTITIES) {
    const entries = (Array.isArray(newItems?.[entity]) ? newItems[entity] : []).slice(0, DETAIL_LIMITS[entity])
    for (const entry of entries) {
      jobs.push(
        (entity === "character" ? buildCharacterDetail(entry, lang, version)
          : entity === "weapon" ? buildWeaponDetail(entry, lang, version)
            : buildArtifactDetail(entry, lang, version)
        ).then(detail => {
          out[entity === "character" ? "characters" : entity === "weapon" ? "weapons" : "artifacts"].push(detail)
          out.fetched = true
        }).catch(() => {})
      )
    }
  }
  await Promise.all(jobs)
  return out
}

// ============================================================
// 版本调整的具体改动
// ============================================================

const sectionOf = change => String(change?.section || "")

/** 单侧改动：安全 HTML（保留关键词色），过长收口 */
function changeHtmlSide(text, limit = CHANGE_HTML_LIMIT) {
  const html = richHtml(text)
  if (html.length <= limit) return html
  // 粗暴截断 HTML 可能切断标签：按纯文本长度截断后再转 HTML
  return richHtml(truncate(cleanRich(text), limit))
}

/** 单侧改动的纯文本（文字兜底与「内容相同」比较用） */
const changePlain = text => cleanRich(richHtml(text))

/**
 * 从原始 diff JSON 里挑选具体改动
 * @param diffs   各版本的 diff JSON（Detector 已抓取的原始清单）
 * @returns { items: [{ entity, entityLabel, name, icon, stars, list: [{ section, label, context, where, before, after }], more, moreText }], total, truncated }
 */
export function buildChanges(diffs, lang = "zh", {
  maxItems = MAX_CHANGED_ITEMS,
  maxPerItem = MAX_CHANGES_PER_ITEM,
  ignoreSections = []
} = {}) {
  const ignore = new Set(ignoreSections)
  const text = T[lang]
  const seen = new Map()
  // 逐版本扫描，后出现的版本覆盖前版本的同名条目（取最终态）
  for (const diff of Array.isArray(diffs) ? diffs : []) {
    if (!isPlainObject(diff) || !Array.isArray(diff.items)) continue
    for (const raw of diff.items) {
      if (!isPlainObject(raw) || raw.status === "added" || !raw.id) continue
      seen.set(`${raw.entity}:${raw.id}`, {
        entity: String(raw.entity),
        id: String(raw.id),
        name: String(raw.name || raw.afterName || raw.id),
        icon: String(raw.icon || ""),
        rarity: raw.rarity,
        changes: Array.isArray(raw.changes) ? raw.changes : []
      })
    }
  }

  const items = []
  let total = 0
  for (const info of seen.values()) {
    if (!ENTITIES.includes(info.entity)) continue
    const pool = []
    const stats = []
    for (const change of info.changes) {
      if (!change || ignore.has(sectionOf(change))) continue
      // 图片 / 立绘 / 图标名变化没有阅读价值，直接跳过
      if (IGNORED_FIELDS.has(String(change.labelKey))) continue
      const before = changePlain(change.before)
      const after = changePlain(change.after)
      // 清洗后内容相同（只是不可见字符差异）的改动跳过
      if (before === after) continue
      if (sectionOf(change) === "stats") stats.push(change)
      else pool.push(change)
    }
    // 全是 stats 数值调整时保留一条示例
    const source = pool.length > 0 ? pool : stats.slice(0, 1)
    if (source.length === 0) continue

    const list = source.slice(0, maxPerItem).map(change => {
      const section = sectionOf(change)
      const label = FIELD_LABELS[lang]?.[change.labelKey] || FIELD_LABELS.zh[change.labelKey] || String(change.labelKey || "")
      const context = truncate(mdSafe(cleanRich(change.context)), 30)
      return {
        section,
        label,
        context,
        // 模板里的「改动位置」：分区 + 字段 + 上下文名（技能 / 命座名等）
        where: [sectionLabel(section, lang), label, context].filter(Boolean).join(" · "),
        before: changeHtmlSide(change.before),
        after: changeHtmlSide(change.after)
      }
    })
    const shown = pool.length > 0 ? pool.length : stats.length
    items.push({
      entity: info.entity,
      entityLabel: entityLabel(info.entity, lang),
      name: mdSafe(info.name),
      icon: iconUrl(info.icon),
      stars: stars(info.rarity),
      list,
      more: Math.max(0, shown - list.length),
      moreText: text.more(Math.max(0, shown - list.length))
    })
    total++
  }

  items.sort((a, b) => a.entity.localeCompare(b.entity))
  const truncated = items.length > maxItems
  return { items: items.slice(0, maxItems), total, truncated }
}

// ============================================================
// 组装与文字兜底
// ============================================================

/**
 * 组装渲染模板的数据
 * @param title 自定义标题（不传则用「测试服详情 from → to」）
 * @returns null（无任何内容）| { title, ... }
 */
export function buildDetailModel({ newDetails, changes, diff, from, to, lang = "zh", title = "" }) {
  const text = T[lang]
  const hasNew = newDetails?.fetched
  const hasChanged = (changes?.items?.length || 0) > 0
  // 版本对比（旧 / 新两栏）由 Compare.js 生成，pages 里是可直接渲染的分页数据
  const hasDiff = Boolean(diff && Array.isArray(diff.pages) && diff.pages.length > 0)
  if (!hasNew && !hasChanged && !hasDiff) return null
  // 只保留渲染需要的字段：items 已在 pages 里，重复落盘会让推送队列翻倍
  const diffData = hasDiff ? {
    from: diff.from,
    to: diff.to,
    generatedAt: diff.generatedAt,
    total: diff.total,
    addedCount: diff.addedCount,
    changedCount: diff.changedCount,
    labels: diff.labels,
    pages: diff.pages
  } : null
  return {
    lang,
    diff: diffData,
    hasDiff,
    title: title || text.detailTitle(from, to),
    generatedAt: formatTime(Date.now()),
    characters: newDetails?.characters || [],
    weapons: newDetails?.weapons || [],
    artifacts: newDetails?.artifacts || [],
    // 有对比页时不再输出旧版「改动明细」单列图，避免同一批改动出两套图
    changed: hasDiff ? [] : (changes?.items || []),
    changedTruncated: !hasDiff && changes?.truncated ? changes.total - changes.items.length : 0,
    changedTruncatedText: !hasDiff && changes?.truncated ? text.moreItems(changes.total - changes.items.length) : "",
    newTitleCharacter: text.newTitle("character"),
    newTitleWeapon: text.newTitle("weapon"),
    newTitleArtifact: text.newTitle("artifact"),
    changedTitle: text.changedTitle,
    // 模板用的静态标签（预渲染成字符串，不传函数：detail 要 JSON 落盘）
    labelTitle: text.title,
    labelRegion: text.region,
    labelConstellationOf: text.constellationOf,
    labelReleased: text.released,
    labelBirthday: text.birthday || (lang === "en" ? "Birthday" : "生日"),
    labelPanel: text.panel,
    labelPanelHp: text.panelHp,
    labelPanelAtk: text.panelAtk,
    labelPanelDef: text.panelDef,
    labelPanelCrit: text.panelCrit,
    labelPanelCritDmg: text.panelCritDmg,
    labelBaseAtk: text.baseAtk,
    labelPassives: text.passives,
    labelConstellations: text.constellations,
    labelPieces: text.pieces,
    labelAscension: text.ascension,
    labelTalentMats: text.talentMats,
    labelNamecard: text.namecard,
    hasNew,
    hasChanged
  }
}

/** 文字兜底：把详情压进一条有长度上限的消息（渲染不可用时用）。改动明细优先于新增详情。 */
export function renderDetailText({ newDetails, changes, comparison, lang = "zh" }) {
  const text = T[lang]
  const lines = []
  const zh = lang !== "en"

  // 有版本对比数据时先用它：条目清单 + 改动规模（比逐条「旧 → 新」更完整）
  const diffText = comparison ? renderComparisonText(comparison, { lang }) : ""
  if (diffText) lines.push(diffText)

  if (changes?.items?.length > 0 && !diffText) {
    lines.push(`${text.changedTitle}：`)
    for (const item of changes.items) {
      const head = `${entityLabelPlural(item.entity, lang)}·${item.name}`
      const first = item.list[0]
      if (!first) {
        lines.push(`${head}（${text.statOnly}）`)
        continue
      }
      const side = html => truncate(cleanRich(html), CHANGE_TEXT_LIMIT)
      lines.push(`${head}：${first.context ? `${first.context}：` : ""}${side(first.before)} → ${side(first.after)}`)
      if (item.list.length > 1) {
        const second = item.list[1]
        lines.push(`  ${second.context ? `${second.context}：` : ""}${side(second.before)} → ${side(second.after)}`)
      }
      if (item.more > 0) lines.push(`  ${text.more(item.more)}`)
    }
    if (changes.truncated) lines.push(text.moreItems(changes.total - changes.items.length))
  }

  if (newDetails?.fetched) {
    if (lines.length > 0) lines.push("")
    for (const character of newDetails.characters) {
      const head = [character.name, character.stars, [character.element, character.weaponType].filter(Boolean).join("·")]
        .filter(Boolean).join(" ")
      lines.push(`【${zh ? "角色" : "Character"}】${head}`)
      if (character.desc) lines.push(character.desc)
      for (const one of character.skills) lines.push(`${text.skills}·${one.name}：${truncate(cleanRich(one.desc), 150)}`)
      for (const one of character.constellations.slice(0, 3)) lines.push(`${text.constellations}·${one.name}：${truncate(cleanRich(one.desc), 120)}`)
    }
    for (const weapon of newDetails.weapons) {
      lines.push(`【${zh ? "武器" : "Weapon"}】${[weapon.name, weapon.stars, weapon.weaponType].filter(Boolean).join(" ")}`)
      if (weapon.r1?.desc) lines.push(`${text.refine(1)}：${truncate(cleanRich(weapon.r1.desc), 180)}`)
      if (weapon.r5?.desc) lines.push(`${text.refine(5)}：${truncate(cleanRich(weapon.r5.desc), 180)}`)
    }
    for (const artifact of newDetails.artifacts) {
      lines.push(`【${zh ? "圣遗物" : "Artifact"}】${[artifact.name, artifact.stars].filter(Boolean).join(" ")}`)
      for (const bonus of artifact.bonuses) {
        lines.push(bonus.need ? `${bonus.need}${zh ? " 件套" : "-pc"}：${truncate(cleanRich(bonus.desc), 180)}` : truncate(cleanRich(bonus.desc), 180))
      }
    }
  }

  const budget = []
  let used = 0
  for (const line of lines) {
    if (used + line.length > DETAIL_TEXT_LIMIT) {
      budget.push(zh ? "…内容较长，已截断" : "…truncated")
      break
    }
    budget.push(line)
    used += line.length
  }
  return budget.join("\n").trim()
}
