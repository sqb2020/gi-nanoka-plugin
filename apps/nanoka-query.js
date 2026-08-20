/* global logger, plugin, segment */

import fs from "fs"
import path from "path"
import { fileURLToPath } from "url"
import { spawn } from "child_process"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const ARTIFACT_DIR = path.join(__dirname, "..", "data", "artifact")
const CHARACTER_DIR = path.join(__dirname, "..", "data", "character")
const WEAPON_DIR = path.join(__dirname, "..", "data", "weapon")
const DIFF_DIR = path.join(__dirname, "..", "data", "diff")

// ============================================================
// 工具函数
// ============================================================

function _normalize(name) {
  return name
    .toLowerCase()
    .replace(/[·.»「」『』（）()\[\]【】"''""]/g, "")
    .replace(/\s+/g, "")
}

function _getEntries(dataDir) {
  if (!fs.existsSync(dataDir)) return []
  return fs.readdirSync(dataDir).filter((f) => {
    const full = path.join(dataDir, f)
    return fs.statSync(full).isDirectory()
  })
}

function _fuzzyMatch(entries, query) {
  const nq = _normalize(query)
  if (!nq) return null
  for (const e of entries) {
    if (_normalize(e) === nq) return e
  }
  for (const e of entries) {
    if (_normalize(e).includes(nq)) return e
  }
  for (const e of entries) {
    if (nq.includes(_normalize(e))) return e
  }
  return null
}

// ============================================================
// 模糊搜索打分（用于 #查询图鉴 返回最贴近的若干结果）
// 综合多种常见模糊匹配法，取最高分：
//   精确/前缀/包含关系、编辑距离相似度、字符二元组 Dice、单字交集 Jaccard
// ============================================================

/** 编辑距离（Levenshtein），按 Unicode 码点逐字比较，适配中日韩字符 */
function _levenshtein(a, b) {
  const la = a.length, lb = b.length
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

/** 字符二元组 Dice 系数（0~1），衡量两个词的字符对重叠程度 */
function _bigramDice(a, b) {
  if (a.length < 2 || b.length < 2) return 0
  const ga = new Set(), gb = new Set()
  for (let i = 0; i < a.length - 1; i++) ga.add(a.slice(i, i + 2))
  for (let i = 0; i < b.length - 1; i++) gb.add(b.slice(i, i + 2))
  if (ga.size === 0 || gb.size === 0) return 0
  let common = 0
  for (const g of ga) if (gb.has(g)) common++
  return (2 * common) / (ga.size + gb.size)
}

/** 单字集合 Jaccard 相似度（0~1），弥补二元组对短词失效的问题 */
function _charJaccard(a, b) {
  const sa = new Set(a), sb = new Set(b)
  if (sa.size === 0 || sb.size === 0) return 0
  let inter = 0
  for (const c of sa) if (sb.has(c)) inter++
  return inter / (sa.size + sb.size - inter)
}

/** 综合打分：归一化后的查询 q 与条目 e 越接近分越高 */
function _scoreEntry(q, e) {
  if (!q || !e) return 0
  if (q === e) return 1000
  let best = 0
  if (e.startsWith(q)) best = Math.max(best, 900)
  if (e.includes(q)) best = Math.max(best, 800)
  if (q.includes(e)) best = Math.max(best, 750)
  const maxLen = Math.max(q.length, e.length) || 1
  const levSim = 1 - _levenshtein(q, e) / maxLen
  if (levSim > best / 1000) best = Math.max(best, levSim * 600)
  const dice = _bigramDice(q, e)
  if (dice * 500 > best) best = Math.max(best, dice * 500)
  const jac = _charJaccard(q, e)
  if (jac * 400 > best) best = Math.max(best, jac * 400)
  return best
}

function _findSingleImage(dataDir, folderName) {
  const dir = path.join(dataDir, folderName)
  if (!fs.existsSync(dir)) return null
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".png"))
  return files.length > 0 ? path.join(dir, files[0]) : null
}

function _findWeaponImage(weaponFolder, refineLevel) {
  const dir = path.join(WEAPON_DIR, weaponFolder)
  if (!fs.existsSync(dir)) return null
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".png"))
  const target = files.find((f) => f.includes(`精${refineLevel}`))
  if (target) return path.join(dir, target)
  if (files.length > 0) return path.join(dir, files[0])
  return null
}

function _readPythonPath() {
  try {
    return JSON.parse(fs.readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "config.json"),
      "utf-8")
    ).python?.path || "python"
  } catch { return "python" }
}

function _runPythonScript(scriptPath) {
  return new Promise((resolve, reject) => {
    const proc = spawn(_readPythonPath(), [scriptPath], {
      cwd: path.dirname(scriptPath),
      shell: false,
    })
    let stdout = ""
    let stderr = ""
    proc.stdout.setEncoding("utf8")
    proc.stderr.setEncoding("utf8")
    proc.stdout.on("data", (data) => { stdout += data; process.stdout.write(data) })
    proc.stderr.on("data", (data) => { stderr += data; process.stderr.write(data) })
    proc.on("close", (code) => {
      if (code !== 0) reject(new Error("退出码 " + code + ": " + stderr))
      else resolve(stdout)
    })
    proc.on("error", reject)
  })
}

function _findLatestDiff() {
  if (!fs.existsSync(DIFF_DIR)) return null
  // 匹配 .jpg, .png, .pdf 文件
  const files = fs.readdirSync(DIFF_DIR).filter((f) => f.endsWith(".jpg") || f.endsWith(".png") || f.endsWith(".pdf"))
  if (files.length === 0) return null
  let bestFile = null
  let bestVer = null
  for (const f of files) {
    let m = f.match(/→(\d+)\.(\d+)(?:\.(\d+))?\.(?:jpg|png|pdf)$/)
    if (!m) {
      m = f.match(/diff_(\d+)\.(\d+)\.(\d+)/)
      if (m) {
        const v = [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)]
        if (!bestVer || v[0] > bestVer[0] || (v[0] === bestVer[0] && v[1] > bestVer[1]) || (v[0] === bestVer[0] && v[1] === bestVer[1] && v[2] > bestVer[2])) {
          bestVer = v; bestFile = f
        }
      }
      continue
    }
    const v = [
      parseInt(m[1], 10),
      parseInt(m[2], 10),
      m[3] !== undefined ? parseInt(m[3], 10) : 0,
    ]
    if (!bestVer || v[0] > bestVer[0] || (v[0] === bestVer[0] && v[1] > bestVer[1]) || (v[0] === bestVer[0] && v[1] === bestVer[1] && v[2] > bestVer[2])) {
      bestVer = v; bestFile = f
    }
  }
  // 如果找到了文件，优先返回同名 .jpg 或 .png（QQ 可直接显示），不存在则返回原始文件
  if (bestFile) {
    const base = bestFile.replace(/\.(jpg|png|pdf)$/, "")
    const pngFile = path.join(DIFF_DIR, `${base}.png`)
    if (fs.existsSync(pngFile)) {
      return [pngFile]
    }
    return [path.join(DIFF_DIR, bestFile)]
  }
  return null
}

function _searchAll(name) {
  const chars = _getEntries(CHARACTER_DIR)
  const mc = _fuzzyMatch(chars, name)
  if (mc) { const img = _findSingleImage(CHARACTER_DIR, mc); if (img) return { type: "角色", name: mc, path: img } }

  const arts = _getEntries(ARTIFACT_DIR)
  const ma = _fuzzyMatch(arts, name)
  if (ma) { const img = _findSingleImage(ARTIFACT_DIR, ma); if (img) return { type: "圣遗物", name: ma, path: img } }

  const wpns = _getEntries(WEAPON_DIR)
  const mw = _fuzzyMatch(wpns, name)
  if (mw) { const img = _findWeaponImage(mw, 1); if (img) return { type: "武器", name: mw, path: img } }

  return null
}

// ============================================================
// Plugin 类
// ============================================================

export class NanokaQuery extends plugin {
  constructor() {
    super({
      name: "gi-nanoka-query",
      dsc: "gi.nanoka.cc 图鉴查询插件",
      event: "message",
      priority: 500,
      rule: [
        { reg: "^#查询图鉴\\s*(.+)$", fnc: "querySearch" },
        { reg: "^#查看图鉴\\s*(.+)$", fnc: "queryIllustrated" },
        { reg: "^#查看精(\\d+)\\s*(.+)$", fnc: "queryWeaponRefine" },
        { reg: "^#查看最新更新$", fnc: "queryLatestDiff" },
        { reg: "^#更新图鉴\\s*(.+)$", fnc: "refreshIllustrated" },
      ],
    })
  }

  async queryIllustrated() {
    const m = this.e.msg.match(/^#查看图鉴\s*(.+)$/)
    if (!m) return false
    const q = m[1].trim()
    if (!q) {
      this.reply("请输入要查询的名称，例如：#查看图鉴 七七", true)
      return false
    }

    logger.mark(`[nanoka-query] 查询图鉴: ${q}`)
    const r = _searchAll(q)
    if (!r) {
      const sug = []
      for (const list of [_getEntries(CHARACTER_DIR), _getEntries(ARTIFACT_DIR), _getEntries(WEAPON_DIR)]) {
        sug.push(...list.filter(n => _normalize(n).includes(_normalize(q)) || _normalize(q).includes(_normalize(n))))
      }
      let msg = `未找到「${q}」对应的图鉴`
      if (sug.length > 0) msg += `\n您是不是想找：${sug.slice(0, 5).join("、")}`
      this.reply(msg, true)
      return false
    }

    logger.mark(`[nanoka-query] 匹配成功: ${r.type}「${r.name}」`)
    this.reply([`「${r.name}」(${r.type})：`, segment.image(r.path)])
    return true
  }

  /** #查询图鉴 <关键字>：模糊搜索全部图鉴，返回最贴近的 3 个结果 */
  async querySearch() {
    const m = this.e.msg.match(/^#查询图鉴\s*(.+)$/)
    if (!m) return false
    const q = m[1].trim()
    if (!q) {
      this.reply("请输入要查询的关键字，例如：#查询图鉴 翠绿", true)
      return false
    }

    logger.mark(`[nanoka-query] 模糊查询: ${q}`)

    // 汇总全部条目（角色/圣遗物/武器）及其类型，统一打分排序
    const entries = []
    const sources = [
      { type: "角色", dir: CHARACTER_DIR },
      { type: "圣遗物", dir: ARTIFACT_DIR },
      { type: "武器", dir: WEAPON_DIR },
    ]
    for (const s of sources) {
      for (const name of _getEntries(s.dir)) {
        entries.push({ type: s.type, name })
      }
    }
    if (entries.length === 0) {
      this.reply("暂无图鉴数据，请先运行截图脚本生成图鉴", true)
      return false
    }

    const nq = _normalize(q)
    const scored = entries
      .map((e) => ({ type: e.type, name: e.name, score: _scoreEntry(nq, _normalize(e.name)) }))
      .sort((a, b) => b.score - a.score)

    // 仅保留达到一定相似度的结果，避免给出完全不相关的条目；最多取 3 个
    const THRESHOLD = 200
    const top = scored.filter((e) => e.score >= THRESHOLD).slice(0, 3)

    if (top.length === 0) {
      this.reply(`未找到与「${q}」相关的图鉴，请换个关键字试试`, true)
      return false
    }

    const lines = [`查询「${q}」最接近的图鉴：`]
    top.forEach((e, i) => {
      lines.push(`${i + 1}. ${e.name}（${e.type}）`)
    })
    lines.push("")
    lines.push(`使用 #查看图鉴 <名称> 查看详情，例如：#查看图鉴 ${top[0].name}`)
    this.reply(lines.join("\n"), true)
    return true
  }

  async queryWeaponRefine() {
    const m = this.e.msg.match(/^#查看精(\d+)\s*(.+)$/)
    if (!m) return false
    const lv = parseInt(m[1], 10)
    const wn = m[2].trim()
    if (!wn) {
      this.reply("请输入武器名称，例如：#查看精3 和璞鸢", true)
      return false
    }
    if (lv < 1 || lv > 5) {
      this.reply("精炼等级范围为 1-5", true)
      return false
    }

    logger.mark(`[nanoka-query] 查询武器精${lv}: ${wn}`)
    const matched = _fuzzyMatch(_getEntries(WEAPON_DIR), wn)
    if (!matched) {
      this.reply(`未找到武器「${wn}」`, true)
      return false
    }

    const img = _findWeaponImage(matched, lv)
    if (!img) {
      this.reply(`武器「${matched}」没有精${lv}的截图`, true)
      return false
    }

    logger.mark(`[nanoka-query] 匹配: ${matched} 精${lv}`)
    this.reply([`「${matched}」精${lv}：`, segment.image(img)])
    return true
  }

  async refreshIllustrated() {
    const m = this.e.msg.match(/^#更新图鉴\s*(.+)$/)
    if (!m) return false
    const q = m[1].trim()
    if (!q) {
      this.reply("请输入要更新的名称，例如：#更新图鉴 七七", true)
      return false
    }

    logger.mark(`[nanoka-query] 更新图鉴: ${q}`)
    const r = _searchAll(q)
    if (!r) {
      const sug = []
      for (const list of [_getEntries(CHARACTER_DIR), _getEntries(ARTIFACT_DIR), _getEntries(WEAPON_DIR)]) {
        sug.push(...list.filter(n => _normalize(n).includes(_normalize(q)) || _normalize(q).includes(_normalize(n))))
      }
      let msg = `未找到「${q}」对应的图鉴`
      if (sug.length > 0) msg += `\n您是不是想找：${sug.slice(0, 5).join("、")}`
      this.reply(msg, true)
      return false
    }

    logger.mark(`[nanoka-query] 匹配成功: ${r.type}「${r.name}」`)

    // 确定脚本路径和数据目录
    let scriptPath = ""
    let dataDir = ""
    if (r.type === "角色") { scriptPath = path.join(__dirname, "..", "bin", "screenshot_character.py"); dataDir = CHARACTER_DIR }
    else if (r.type === "圣遗物") { scriptPath = path.join(__dirname, "..", "bin", "screenshot_artifact.py"); dataDir = ARTIFACT_DIR }
    else if (r.type === "武器") { scriptPath = path.join(__dirname, "..", "bin", "screenshot_weapon.py"); dataDir = WEAPON_DIR }
    else {
      this.reply(`未知类型: ${r.type}`, true)
      return false
    }

    // 删除对应数据文件夹
    const targetDir = path.join(dataDir, r.name)
    if (fs.existsSync(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true })
      logger.mark(`[nanoka-query] 已删除: ${targetDir}`)
    }

    // 运行对应的全量截图脚本
    this.reply(`正在更新「${r.name}」(${r.type})，请稍候...`, true)
    try {
      await _runPythonScript(scriptPath)
      logger.mark("[nanoka-query] 截图完成")
      this.reply(`「${r.name}」(${r.type}) 更新完成`, true)
    } catch (e) {
      logger.error(`[nanoka-query] 截图失败: ${e.message}`)
      this.reply(`「${r.name}」(${r.type}) 更新失败: ${e.message}`, true)
    }
    return true
  }

  async queryLatestDiff() {
    logger.mark(`[nanoka-query] 查询最新更新`)
    const imgs = _findLatestDiff()
    if (!imgs) { this.reply("暂无更新截图数据", true); return false }

    const ver = path.basename(imgs[0]).replace(/^diff_/, "").replace(/_\d+\.(jpg|png|pdf)$/, "").replace(/\.(jpg|png|pdf)$/, "")
    logger.mark(`[nanoka-query] 最新更新: ${ver} (${imgs.length} 张)`)

    // highway 图片上传（异步）不稳定，一律用文件形式发送 diff 截图
    if (imgs.every((p) => p.endsWith(".jpg") || p.endsWith(".png"))) {
      try {
        const fileParts = [`最新更新 (${ver})：`]
        for (const img of imgs) {
          fileParts.push(segment.file(img))
        }
        this.reply(fileParts)
      } catch {
        this.reply(`最新更新 (${ver})：文件发送失败，请查看 data/diff 目录`)
      }
    } else {
      // 有 PDF 文件
      const pdf = imgs.find((p) => p.endsWith(".pdf"))
      try {
        this.reply([`最新更新 (${ver})：`, segment.file(pdf || imgs[0])])
      } catch {
        this.reply([`最新更新 (${ver})：文件已保存至 data/diff 目录`])
      }
    }
    return true
  }
}
