/* global Bot, logger, segment */

import fs from "fs"
import path from "path"
import { fileURLToPath } from "url"
import { spawn } from "child_process"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const BIN_DIR = path.join(__dirname, "..", "bin")
const CONFIG_PATH = path.join(BIN_DIR, "config.json")

function _readConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8"))
  } catch { return {} }
}

function _readPythonPath() {
  return _readConfig().python?.path || "python"
}

function _readAdminQQ() {
  return _readConfig().admin?.qq || 3138739755
}

/** 额外的私聊推送对象（除 admin.qq 外） */
function _readNotifyFriends() {
  const friends = _readConfig().notify?.friends
  return Array.isArray(friends) ? friends.filter((v) => v !== null && v !== undefined && v !== "") : []
}

/** 群聊推送对象 */
function _readNotifyGroups() {
  const groups = _readConfig().notify?.groups
  return Array.isArray(groups) ? groups.filter((v) => v !== null && v !== undefined && v !== "") : []
}

const INTERVAL_MS = 2 * 60 * 60 * 1000

// ============================================================
// CDN API 常量 — 网站数据由 CDN 直接提供 JSON，不再依赖 HTML 解析
// ============================================================
const MANIFEST_URL = "https://static.nanoka.cc/manifest.json"
const API_BASE = "https://static.nanoka.cc/gi"

const CATEGORY_API_NAMES = {
  "角色": "character",
  "圣遗物": "artifact",
  "武器": "weapon",
}

// ============================================================
// 各分类常量
// ============================================================
const CATEGORIES = [
  {
    name: "diff",
    url: "https://gi.nanoka.cc/diff",
    dataDir: path.join(__dirname, "..", "data", "diff"),
    script: path.join(BIN_DIR, "screenshot_diff.py"),
  },
  {
    name: "角色",
    url: "https://gi.nanoka.cc/character",
    dataDir: path.join(__dirname, "..", "data", "character"),
    script: path.join(BIN_DIR, "screenshot_character.py"),
    parseItems: parseCharacterItems,
  },
  {
    name: "圣遗物",
    url: "https://gi.nanoka.cc/artifact",
    dataDir: path.join(__dirname, "..", "data", "artifact"),
    script: path.join(BIN_DIR, "screenshot_artifact.py"),
    parseItems: parseArtifactItems,
  },
  {
    name: "武器",
    url: "https://gi.nanoka.cc/weapon",
    dataDir: path.join(__dirname, "..", "data", "weapon"),
    script: path.join(BIN_DIR, "screenshot_weapon.py"),
    parseItems: parseWeaponItems,
    // CDN weapon.json 包含超越武器/皮肤（ID 以 3 开头）和特殊道具（type=ITEM_*），
    // 保留 ID 以 1 开头的普通武器，与 screenshot_weapon.py 的 DOM 提取结果一致
    filterRawData: (rawData) => {
      const filtered = {}
      for (const key in rawData) {
        if (key.startsWith("1")) {
          filtered[key] = rawData[key]
        }
      }
      return filtered
    },
  },
]

// ============================================================
// 工具函数
// ============================================================

/** 从 CDN 获取 JSON 数据 */
async function fetchJson(url, timeoutMs = 15000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

/** 获取 manifest 并返回 GI 游戏数据部分的 latest 版本号 */
async function fetchLatestVersion() {
  const manifest = await fetchJson(MANIFEST_URL)
  const gi = manifest?.gi
  if (!gi?.latest) throw new Error("manifest 中未找到 gi.latest")
  return gi.latest
}

/** 获取指定分类的 CDN JSON URL */
function getCategoryApiUrl(version, catName) {
  const apiName = CATEGORY_API_NAMES[catName]
  if (!apiName) throw new Error(`未知分类: ${catName}`)
  return `${API_BASE}/${version}/${apiName}.json`
}

// 保留旧函数作回退（若网站恢复 data-sveltekit-fetched 模式）
function extractSveltekitJson(html, keyword) {
  const regex = new RegExp(
    `<script[^>]*data-sveltekit-fetched[^>]*data-url="[^"]*${keyword}[^"]*"[^>]*>(.*?)</script>`,
    "s"
  )
  const m = html.match(regex)
  if (!m) return null
  try {
    const wrapper = JSON.parse(m[1])
    if (wrapper.body) return JSON.parse(wrapper.body)
    return wrapper
  } catch {
    return null
  }
}

function parseCharacterItems(data) {
  const items = []
  for (const key in data) {
    const item = data[key]
    items.push({ name: item.zh || item.en || key })
  }
  return items
}

function parseArtifactItems(data) {
  const items = []
  for (const key in data) {
    const item = data[key]
    const setValues = Object.values(item.set || {})
    let name = String(item.id || key)
    if (setValues.length > 0) {
      const nameObj = setValues[0].name || {}
      name = nameObj.zh || nameObj.en || name
    }
    items.push({ name })
  }
  return items
}

function parseWeaponItems(data) {
  const items = []
  for (const key in data) {
    const item = data[key]
    items.push({ name: item.zh || item.en || key })
  }
  return items
}

function getLocalItems(dataDir, isDiff) {
  if (!fs.existsSync(dataDir)) return []
  if (isDiff) {
    return fs.readdirSync(dataDir).filter((f) => f.endsWith(".jpg") || f.endsWith(".png") || f.endsWith(".pdf"))
  }
  return fs.readdirSync(dataDir).filter((f) => {
    const full = path.join(dataDir, f)
    return fs.statSync(full).isDirectory()
  })
}

/**
 * 运行 Python 截图脚本
 */
function runPythonScript(scriptPath, extraArgs = []) {
  return new Promise((resolve, reject) => {
    const proc = spawn(_readPythonPath(), [scriptPath, ...extraArgs], {
      cwd: path.dirname(scriptPath),
      shell: false,
    })
    let stdout = ""
    let stderr = ""
    proc.stdout.setEncoding("utf8")
    proc.stderr.setEncoding("utf8")
    proc.stdout.on("data", (data) => {
      stdout += data
      process.stdout.write(data)
    })
    proc.stderr.on("data", (data) => {
      stderr += data
      process.stderr.write(data)
    })
    proc.on("close", (code) => {
      if (code !== 0 && stderr.includes("Error") && !stdout.includes("完成")) {
        reject(new Error(`退出码 ${code}: ${stderr}`))
      } else {
        resolve(stdout)
      }
    })
    proc.on("error", reject)
  })
}

/**
 * 向所有配置的收件人推送更新通知。
 * 收件人来源（详见 bin/config.json 的 notify 段）：
 *   1. admin.qq            — 私聊（保持向后兼容）
 *   2. notify.friends[]    — 额外私聊
 *   3. notify.groups[]     — 群聊
 */
function _getNotifyTargets() {
  return {
    friends: [_readAdminQQ(), ..._readNotifyFriends()],
    groups: _readNotifyGroups(),
  }
}

async function sendNotify(message) {
  const bot = global.Bot
  if (!bot) {
    logger.warn("[nanoka-updater] Bot 实例不可用，无法发送通知")
    return
  }

  const { friends, groups } = _getNotifyTargets()

  if (friends.length === 0 && groups.length === 0) {
    logger.warn("[nanoka-updater] 未配置任何推送对象，跳过通知")
    return
  }

  // 逐个发送，单个失败不影响其他收件人
  for (const qq of friends) {
    try {
      await bot.pickFriend(qq).sendMsg(message)
      logger.mark(`[nanoka-updater] 已发送私聊通知: ${qq}`)
    } catch (e) {
      logger.error(`[nanoka-updater] 发送私聊失败 (${qq}): ${e.message}`)
    }
  }
  for (const gid of groups) {
    try {
      await bot.pickGroup(gid).sendMsg(message)
      logger.mark(`[nanoka-updater] 已发送群聊通知: ${gid}`)
    } catch (e) {
      logger.error(`[nanoka-updater] 发送群聊失败 (${gid}): ${e.message}`)
    }
  }
}

function _findScreenshotDir(dataDir, name) {
  if (!name || !fs.existsSync(dataDir)) return null
  const exact = path.join(dataDir, name)
  if (fs.existsSync(exact) && fs.statSync(exact).isDirectory()) return exact

  try {
    const folders = fs.readdirSync(dataDir).filter((entry) =>
      fs.statSync(path.join(dataDir, entry)).isDirectory()
    )
    const matched = folders.find((folder) => folder.includes(name) || name.includes(folder))
    return matched ? path.join(dataDir, matched) : null
  } catch {
    return null
  }
}

function _getUpdatedScreenshotPaths(changedByEntity) {
  const paths = []
  const categories = [
    { entity: "character", name: "角色", files: (folder, item) => [path.join(folder, `${item}.png`)] },
    { entity: "artifact", name: "圣遗物", files: (folder, item) => [path.join(folder, `${item}.png`)] },
    {
      entity: "weapon",
      name: "武器",
      files: (folder, item) => {
        const refineFiles = Array.from({ length: 5 }, (_, index) =>
          path.join(folder, `${item}_精${index + 1}.png`)
        )
        const noSliderFile = path.join(folder, `${item}.png`)
        return refineFiles.some((file) => fs.existsSync(file)) ? refineFiles : [noSliderFile]
      },
    },
  ]

  for (const category of categories) {
    const names = changedByEntity?.[category.entity] || []
    const config = CATEGORIES.find((entry) => entry.name === category.name)
    if (!config) continue

    for (const item of [...new Set(names.filter(Boolean))]) {
      const folder = _findScreenshotDir(config.dataDir, item)
      if (!folder) {
        logger.warn(`[nanoka-updater] 未找到 ${category.name}「${item}」的截图目录`)
        continue
      }
      const folderName = path.basename(folder)
      const candidates = category.files(folder, folderName)
      const existing = candidates.filter((file) => fs.existsSync(file))
      if (existing.length === 0) {
        logger.warn(`[nanoka-updater] ${category.name}「${item}」没有可发送的截图`)
        continue
      }
      paths.push({ category: category.name, item, files: existing })
    }
  }
  return paths
}

function _findDiffScreenshot(diffResult) {
  if (!fs.existsSync(path.join(__dirname, "..", "data", "diff"))) return null

  const version = diffResult?.names?.[0] || ""
  const [fromVer, toVer] = version.split("->")
  if (!fromVer || !toVer) return null

  const diffDir = path.join(__dirname, "..", "data", "diff")
  const baseNames = [
    `diff_${fromVer}→${toVer}`,
    `diff_${fromVer}->${toVer}`,
  ]
  const extensions = [".png", ".jpg"]
  for (const baseName of baseNames) {
    for (const extension of extensions) {
      const file = path.join(diffDir, `${baseName}${extension}`)
      if (fs.existsSync(file)) return file
    }
  }

  return null
}

function _buildDiffForwardNodes(diffResult, changedByEntity) {
  const version = diffResult?.names?.[0] || "未知版本"
  const diffScreenshot = _findDiffScreenshot(diffResult)
  const entries = _getUpdatedScreenshotPaths(changedByEntity)
  const botId = String(global.Bot?.uin || 0)
  const headerMessage = [`本次更新：${version}`, "以下为本次 diff 涉及的截图。"]
  if (diffScreenshot) {
    headerMessage.push(segment.image(diffScreenshot))
  } else {
    logger.warn(`[nanoka-updater] 未找到 diff「${version}」的截图文件`)
  }

  const nodes = [
    {
      nickname: "nanoka 图鉴更新",
      user_id: botId,
      message: headerMessage,
    },
  ]

  for (const entry of entries) {
    nodes.push({
      nickname: "nanoka 图鉴更新",
      user_id: botId,
      message: [
        `【${entry.category}】${entry.item}`,
        ...entry.files.map((file) => segment.image(file)),
      ],
    })
  }

  if (entries.length === 0) {
    nodes.push({
      nickname: "nanoka 图鉴更新",
      user_id: botId,
      message: "未找到可发送的更新截图，请查看机器人日志。",
    })
  }
  return nodes
}

async function sendDiffForward(diffResult, changedByEntity) {
  const bot = global.Bot
  if (!bot) {
    logger.warn("[nanoka-updater] Bot 实例不可用，无法发送更新聊天记录")
    return
  }

  const { friends, groups } = _getNotifyTargets()
  const nodes = _buildDiffForwardNodes(diffResult, changedByEntity)
  const sendTo = async (target, label, id) => {
    try {
      if (typeof target.sendForwardMsg !== "function") {
        throw new Error("当前适配器不支持 sendForwardMsg")
      }
      await target.sendForwardMsg(nodes)
      logger.mark(`[nanoka-updater] 已发送更新聊天记录: ${label} ${id}`)
    } catch (e) {
      logger.error(`[nanoka-updater] 发送更新聊天记录失败 (${label} ${id}): ${e.message}`)
    }
  }

  for (const qq of friends) await sendTo(bot.pickFriend(qq), "私聊", qq)
  for (const gid of groups) await sendTo(bot.pickGroup(gid), "群聊", gid)
}

/**
 * 当 diff 检测到新版本时，直接拉取 /diff 页面的权威变更清单
 * (https://static.nanoka.cc/gi/{toVer}/diff/from-{fromVer}/{lang}.json)。
 *
 * 设计理由：自行比对两版本 CDN JSON 的字段是否一致，并不能可靠判断「某项目在
 * 页面上是否真的改了」（文案修正、图片更换、排版调整等可能 JSON 结构一致但页面
 * 已变）。而 /diff 页面列出的条目是网站官方计算出的「确定有更改」的项目，应以它
 * 为唯一依据，决定删除哪些本地截图文件夹并重新截图。
 *
 * 流程：
 *   1. 拉取 diff JSON，取 items[]（每项含 entity / status / name / beforeName / afterName）
 *   2. 按 entity (character/weapon/artifact) 分到对应分类
 *   3. 删除 beforeName / afterName / name 对应的本地文件夹（含模糊匹配）
 *   4. 运行该分类的全量截图脚本（脚本自动跳过已存在截图，仅重抓被删的变更项）
 */
async function handleDiffUpdate(diffResult) {
  const versionStr = diffResult.names[0]  // e.g. "7.0.50->7.0.51"
  const [fromVer, toVer] = versionStr.split("->")
  if (!fromVer || !toVer) {
    logger.warn(`[nanoka-updater] 无法解析版本号: ${versionStr}`)
    return null
  }

  logger.mark(`[nanoka-updater] diff 触发版本变更: ${fromVer} → ${toVer}`)

  // 拉取 /diff 页面的权威变更清单（与截图同语言，保证名称可比对本地文件夹）
  const lang = _readConfig().screenshot?.language || "zh"
  const diffApiUrl = `${API_BASE}/${toVer}/diff/from-${fromVer}/${lang}.json`
  logger.mark(`[nanoka-updater] diff 清单 URL: ${diffApiUrl}`)

  let diffData
  try {
    diffData = await fetchJson(diffApiUrl)
  } catch (e) {
    logger.warn(`[nanoka-updater] 获取 diff 清单失败: ${e.message}，跳过删除/重截`)
    return null
  }

  const items = Array.isArray(diffData?.items) ? diffData.items : []
  if (items.length === 0) {
    logger.mark(`[nanoka-updater] diff 清单为空，无需处理`)
    return {}
  }

  logger.mark(`[nanoka-updater] diff 清单共 ${items.length} 项，按 entity 分组处理`)

  // entity -> 本地分类
  const ENTITY_TO_CAT = {
    character: CATEGORIES.find((c) => c.name === "角色"),
    artifact: CATEGORIES.find((c) => c.name === "圣遗物"),
    weapon: CATEGORIES.find((c) => c.name === "武器"),
  }

  // 按 entity 分组
  const byEntity = {}
  for (const it of items) {
    if (!it?.entity) continue
    if (!byEntity[it.entity]) byEntity[it.entity] = []
    byEntity[it.entity].push(it)
  }

  // 收集各 entity 的变更名称，供更新通知使用（角色/武器/圣遗物）。
  // 名称取 it.name || it.afterName，即变更后的当前名称。
  const changedByEntity = {}
  for (const entity of Object.keys(byEntity)) {
    changedByEntity[entity] = byEntity[entity].map((i) => i.name || i.afterName).filter(Boolean)
  }

  for (const entity of Object.keys(byEntity)) {
    const cat = ENTITY_TO_CAT[entity]
    if (!cat) {
      logger.mark(`[nanoka-updater] 忽略未知 entity: ${entity} (${byEntity[entity].length} 项)`)
      continue
    }

    const changed = byEntity[entity]
    logger.mark(`[nanoka-updater] ${cat.name} diff 列出 ${changed.length} 项变更: ${changed.map((i) => i.name || i.afterName).join("、")}`)

    // 收集候选名称：beforeName / afterName / name 均可能对应本地文件夹。
    // 重命名时本地文件夹在 beforeName 下；新增/普通变更则在 name(=afterName) 下。
    let deletedCount = 0
    for (const it of changed) {
      const candidates = new Set()
      for (const n of [it.beforeName, it.afterName, it.name]) {
        if (n) candidates.add(n)
      }

      for (const cand of candidates) {
        const folderPath = path.join(cat.dataDir, cand)
        if (fs.existsSync(folderPath)) {
          fs.rmSync(folderPath, { recursive: true, force: true })
          logger.mark(`[nanoka-updater] 已删除 ${cat.name} 文件夹: ${cand}`)
          deletedCount++
          continue
        }
        // 模糊匹配本地文件夹
        let localFolders = []
        try { localFolders = fs.readdirSync(cat.dataDir).filter((f) => fs.statSync(path.join(cat.dataDir, f)).isDirectory()) } catch {}
        const matched = localFolders.find((f) => f.includes(cand) || cand.includes(f))
        if (matched) {
          fs.rmSync(path.join(cat.dataDir, matched), { recursive: true, force: true })
          logger.mark(`[nanoka-updater] 已删除(模糊匹配) ${cat.name} 文件夹: ${matched}`)
          deletedCount++
        }
      }
    }

    if (deletedCount > 0) {
      logger.mark(`[nanoka-updater] ${cat.name} 已删除 ${deletedCount} 个本地文件夹`)
    } else {
      logger.mark(`[nanoka-updater] ${cat.name} 无本地文件夹被删除（纯新增条目，直接截图）`)
    }

    // diff 有更新：删除完毕后运行该分类的全量截图脚本。脚本内部会自动跳过已存在
    // 的截图，因此实际只会重抓刚才被删除的变更项以及尚不存在的新增项。
    logger.mark(`[nanoka-updater] ${cat.name} diff 触发全量截图 (${changed.length} 项变更)`)
    try {
      await runPythonScript(cat.script)
      logger.mark(`[nanoka-updater] ${cat.name} diff 触发截图完成`)
    } catch (e) {
      logger.error(`[nanoka-updater] ${cat.name} diff 触发截图失败: ${e.message}`)
    }
  }

  return changedByEntity
}

// ============================================================
// 更新检查函数
// ============================================================

/**
 * 检查版本更新（diff）
 * 策略：
 *   1. 从 manifest 检查是否有新的数据版本（可用版本列表变化 = 可能有新 diff）
 *   2. 运行截图脚本（脚本内部会跳过已存在的截图）
 *   3. 检查是否有新截图文件生成
 */
async function checkDiffUpdate(cat) {
  logger.mark(`[nanoka-updater] 检查${cat.name}更新`)

  try {
    const manifest = await fetchJson(MANIFEST_URL)
    const gi = manifest?.gi
    if (gi?.latest) {
      logger.mark(`[nanoka-updater] manifest 最新版本: ${gi.latest}`)
    }
  } catch (e) {
    logger.warn(`[nanoka-updater] 获取 manifest 失败: ${e.message}`)
  }

  // 运行截图脚本（脚本会自己判断是否已有截图并跳过）
  logger.mark(`[nanoka-updater] diff 运行截图脚本...`)

  const beforeFiles = getLocalItems(cat.dataDir, true)

  try {
    await runPythonScript(cat.script)
  } catch (e) {
    logger.error(`[nanoka-updater] diff 截图脚本失败: ${e.message}`)
    // 即使脚本失败，也检查是否有新文件
  }

  const afterFiles = getLocalItems(cat.dataDir, true)
  const newFiles = afterFiles.filter((f) => !beforeFiles.includes(f))

  if (newFiles.length > 0) {
    const latestFile = newFiles.sort().pop()
    const version = latestFile
      .replace(/^diff_/, "")
      .replace(/_\d+\.(png|jpg|pdf)$/, "")
      .replace(/\.(png|jpg|pdf)$/, "")
      .replace(/→/g, "->")
    logger.mark(`[nanoka-updater] diff 更新: ${version}`)
    return { summary: `${cat.name}: ${version}`, names: [version] }
  }

  logger.mark(`[nanoka-updater] diff 无新截图生成`)
  return null
}

/**
 * 检查分类更新（角色/圣遗物/武器）
 * 策略：
 *   1. 从 CDN 直接获取 JSON 数据列表
 *   2. 与本地目录对比，找出缺失项
 *   3. 若有缺失，为缺失项生成增量更新的 update-list JSON，
 *      然后运行截图脚本的 --update-list 增量模式
 */
async function checkCategoryUpdate(cat) {
  logger.mark(`[nanoka-updater] 检查${cat.name}更新`)

  // ===== 方法 1: 从 CDN API 获取数据 =====
  let webItems = null
  let fromCdn = false

  try {
    const latestVersion = await fetchLatestVersion()
    const apiUrl = getCategoryApiUrl(latestVersion, cat.name)
    logger.mark(`[nanoka-updater] ${cat.name} CDN URL: ${apiUrl}`)

    let jsonData = await fetchJson(apiUrl)
    // 如果分类定义了 filterRawData，先过滤原始数据（如武器排除皮肤）
    if (cat.filterRawData) {
      const before = Object.keys(jsonData).length
      jsonData = cat.filterRawData(jsonData)
      const after = Object.keys(jsonData).length
      if (after < before) {
        logger.mark(`[nanoka-updater] ${cat.name} filterRawData 过滤掉 ${before - after} 个非标准条目`)
      }
    }
    webItems = cat.parseItems(jsonData)
    fromCdn = true
    logger.mark(`[nanoka-updater] ${cat.name} CDN 上有 ${webItems.length} 项`)
  } catch (e) {
    logger.warn(`[nanoka-updater] ${cat.name} CDN 获取失败: ${e.message}`)
  }

  // ===== 方法 2: 从 HTML 提取（向后兼容） =====
  if (!webItems) {
    try {
      const res = await fetch(cat.url)
      if (res.ok) {
        const html = await res.text()
        const keyword = cat.name === "角色" ? "character.json"
          : cat.name === "圣遗物" ? "artifact.json" : "weapon.json"
        const jsonData = extractSveltekitJson(html, keyword)
        if (jsonData) {
          webItems = cat.parseItems(jsonData)
          logger.mark(`[nanoka-updater] ${cat.name} HTML 解析到 ${webItems.length} 项`)
        }
      }
    } catch (e) {
      logger.warn(`[nanoka-updater] ${cat.name} HTML 解析失败: ${e.message}`)
    }
  }

  // 两种方法都失败了 → 回退到全量截图
  if (!webItems) {
    logger.warn(`[nanoka-updater] ${cat.name} 无法获取数据列表，运行全量截图脚本...`)
    const beforeDirs = getLocalItems(cat.dataDir, false)
    await runPythonScript(cat.script)
    const afterDirs = getLocalItems(cat.dataDir, false)
    const newDirs = afterDirs.filter((d) => !beforeDirs.includes(d))
    if (newDirs.length > 0) {
      logger.mark(`[nanoka-updater] ${cat.name} 新增 ${newDirs.length} 项: ${newDirs.join(", ")}`)
      return { summary: `${cat.name}: 新增 ${newDirs.length} 项`, names: newDirs }
    }
    logger.mark(`[nanoka-updater] ${cat.name} 无更新`)
    return null
  }

  // ===== 对比本地数据，找出缺失项 =====
  const localItems = getLocalItems(cat.dataDir, false)
  const localSet = new Set(localItems)
  const missing = webItems.filter((item) => !localSet.has(item.name))

  if (missing.length === 0) {
    logger.mark(`[nanoka-updater] ${cat.name} 无缺失`)
    return null
  }

  logger.mark(`[nanoka-updater] ${cat.name} 缺失 ${missing.length} 项: ${missing.map(i => i.name).join(", ")}`)

  // ===== 增量更新：仅截图缺失项 =====
  if (fromCdn) {
    // 如果有 CDN 数据，可以精确识别缺失项的 id，构建增量更新列表
    // 但现有的 Python 脚本的增量模式依赖 id，而我们从 CDN 获取的 key 就是 id
    // 然而 parseItems 只提取了 name，丢弃了 id。
    // 这里我们尝试重新获取原始数据来构建带 id 的 update-list
    try {
      const latestVersion = await fetchLatestVersion()
      const apiUrl = getCategoryApiUrl(latestVersion, cat.name)
      const rawData = await fetchJson(apiUrl)
      const apiName = CATEGORY_API_NAMES[cat.name]

      // 找到缺失项对应的 id。
      // displayName 必须与各分类 parseItems 的取名逻辑完全一致，否则
      // missing.name 与 displayName 对不上 → 永远找不到 id → 增量列表为空 →
      // 缺失项不会被截图 → 每次启动都报「新增」（冰之川与雪之砂、祭风之人 即如此）。
      // 角色/武器的名称在顶层 zh/en，可直接取；圣遗物的名称却嵌套在
      // set[0].name.{zh/en}（artifact.json 的条目没有顶层 zh/en），因此对圣遗物
      // 必须复用 parseArtifactItems 的取名逻辑，否则 displayName 退化为原始 key
      // （如 "15004"）永远匹配不到名称。
      const missingIds = []
      for (const key in rawData) {
        const item = rawData[key]
        let displayName = item.zh || item.en || key
        if (cat.parseItems === parseArtifactItems) {
          const setValues = Object.values(item.set || {})
          if (setValues.length > 0) {
            const nameObj = setValues[0].name || {}
            displayName = nameObj.zh || nameObj.en || String(item.id || key)
          } else {
            displayName = String(item.id || key)
          }
        }
        if (missing.some(m => m.name === displayName)) {
          missingIds.push(key)
        }
      }

      if (missingIds.length > 0) {
        // 构建 update-list JSON
        const updateList = { [apiName + "s"]: missingIds.map(id => ({ id })) }
        const tmpFile = path.join(BIN_DIR, `_update_${apiName}.json`)
        fs.writeFileSync(tmpFile, JSON.stringify(updateList, null, 2), "utf-8")

        logger.mark(`[nanoka-updater] ${cat.name} 增量更新 ${missingIds.length} 项`)
        try {
          await runPythonScript(cat.script, ["--update-list", tmpFile])
          logger.mark(`[nanoka-updater] ${cat.name} 增量截图完成`)
        } catch (e) {
          logger.error(`[nanoka-updater] ${cat.name} 增量截图失败: ${e.message}`)
        }
        // 清理临时文件
        try { fs.unlinkSync(tmpFile) } catch {}
      }
    } catch (e) {
      logger.warn(`[nanoka-updater] ${cat.name} 增量更新失败，运行全量截图: ${e.message}`)
      await runPythonScript(cat.script)
    }
  } else {
    // 没有 CDN 数据（从 HTML 解析的），运行全量截图
    logger.mark(`[nanoka-updater] ${cat.name} 运行全量截图...`)
    await runPythonScript(cat.script)
  }

  // 返回更新通知
  return {
    summary: `${cat.name}: 新增 ${missing.length} 项`,
    names: missing.map((i) => i.name),
  }
}

// ============================================================
// 入口
// ============================================================

/**
 * 构建 diff（版本变更）更新通知消息。
 * 仅当 diff 检测到新版本时发送；截图脚本/分类检查脚本发现的新截图项目
 * 不再走通知，只在后台日志记录。
 *
 * 格式：
 *   nanoka 图鉴更新通知
 *
 *   【diff: 7.0.50->7.0.51】
 *   角色更新：name1、name2      ← 仅有变更时出现
 *   武器更新：name1             ← 仅有变更时出现
 *   圣遗物更新：name1           ← 仅有变更时出现
 *
 *   查看图鉴请输入例如："..."    ← 始终发送
 *   查看精通武器请输入例如："..." ← 始终发送
 */
function buildDiffNotification(diffResult, changedByEntity) {
  const version = (diffResult && diffResult.names && diffResult.names[0]) || ""
  const lines = []
  lines.push("nanoka 图鉴更新通知")
  lines.push("")
  lines.push(`【diff: ${version}】`)

  // 三类变更名称：仅有该分类有变更时才列出（前三行「有更新才发」）
  const sections = [
    { key: "character", label: "角色更新" },
    { key: "weapon", label: "武器更新" },
    { key: "artifact", label: "圣遗物更新" },
  ]
  for (const sec of sections) {
    const names = (changedByEntity && changedByEntity[sec.key]) || []
    if (names.length > 0) {
      lines.push(`${sec.label}：${names.join("、")}`)
    }
  }

  // 固定发送的查看指引（后两行「必发」）
  lines.push("")
  lines.push(`查看图鉴请输入例如：“#查看图鉴沃雅妮莎”、“#查看图鉴息灾”、“#查看图鉴翠绿之影”。`)
  lines.push(`查看精通武器请输入例如：“#查看精2白湖冬羽”`)
  return lines.join("\n")
}

export async function checkAndUpdate() {
  logger.mark("[nanoka-updater] ===== 开始检查更新 =====")

  // 1. 检查 diff（版本变更）。仅 diff 有更新时才发送通知；
  //    通知内容 = diff 版本 + 各分类变更名称（有变更才列）+ 固定的查看指引。
  let diffResult = null
  let changedByEntity = null
  try {
    diffResult = await checkDiffUpdate(CATEGORIES[0])
    if (diffResult) {
      // diff 有更新 → 逐版本比对 CDN 数据，
      // 删除变更项对应的本地截图文件夹并重新截图；返回各 entity 的变更名称
      changedByEntity = await handleDiffUpdate(diffResult)
    }
  } catch (err) {
    logger.error(`[nanoka-updater] diff 检查失败: ${err.message}`)
  }

  // 2. diff 处理完毕后立刻发送更新通知（不等后续分类检查，避免长时间延迟）
  if (diffResult) {
    const msg = buildDiffNotification(diffResult, changedByEntity)
    await sendNotify(msg)
    await sendDiffForward(diffResult, changedByEntity)
    logger.mark(`[nanoka-updater] 已发送 diff 更新通知`)
  } else {
    logger.mark("[nanoka-updater] 无 diff 更新，跳过通知")
  }

  // 3. 分类检查（角色/圣遗物/武器）：补齐缺失项截图。
  //    截图脚本/检查脚本发现新截图项目时仅在后台日志记录，不再发送通知。
  for (let i = 1; i < CATEGORIES.length; i++) {
    try {
      await checkCategoryUpdate(CATEGORIES[i])
    } catch (err) {
      logger.error(`[nanoka-updater] ${CATEGORIES[i].name} 检查失败: ${err.message}`)
    }
  }

  logger.mark("[nanoka-updater] ===== 更新检查完成 =====")
}

export function startNanokaUpdater() {
  const doFirstCheck = async () => {
    await checkAndUpdate()
    setInterval(checkAndUpdate, INTERVAL_MS)
    logger.mark("[nanoka-updater] 已启动 2 小时定时更新检查")
  }

  const bot = global.Bot
  if (bot && (bot.pickFriend || bot.pickGroup)) {
    doFirstCheck()
  } else if (bot && bot.on) {
    const handler = () => {
      bot.off?.("system.online", handler)
      doFirstCheck()
    }
    bot.on("system.online", handler)
  } else {
    logger.warn("[nanoka-updater] 未检测到 Bot 实例，30 秒后尝试首次检查")
    setTimeout(doFirstCheck, 30000)
  }
}