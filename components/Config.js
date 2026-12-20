/* global logger */

/**
 * 配置读写
 *
 * 默认值在 config/default_config/push.yaml，用户配置在 config/config/push.yaml，
 * 读取时深合并（用户没写的键沿用默认值）。锅巴面板保存的是带点号的字段名
 * （如 notify.newCharacter），这里统一展开成嵌套结构后再写入。
 */
import fs from "fs"
import path from "path"
import YAML from "yaml"
import { ROOT, atomicWrite, deepMerge, isPlainObject } from "./Storage.js"

const DEFAULT_FILE = path.join(ROOT, "config", "default_config", "push.yaml")
const USER_FILE = path.join(ROOT, "config", "config", "push.yaml")

/** 能被 cron 均匀表达、且间隔合理的检查间隔（分钟） */
export const INTERVALS = [5, 10, 12, 15, 20, 30, 60, 120, 180, 240, 360, 480, 720, 1440]
export const DEFAULT_INTERVAL = 120
export const PERMISSIONS = ["master", "owner", "admin", "all"]

/** 默认配置文件缺失或写坏时的兜底，与 push.yaml 保持一致 */
const FALLBACK = {
  checkInterval: DEFAULT_INTERVAL,
  language: "zh",
  groups: [],
  friends: [],
  notify: {
    newCharacter: true,
    newWeapon: true,
    newArtifact: true,
    versionDiff: true,
    liveVersion: true,
    withImage: true,
    merge: true
  },
  notifyCharacterVariants: false,
  notifyBeyondWeapon: false,
  diffIgnoreSections: [],
  splitByCategory: true,
  diffSkipQuotes: true,
  diffSkipStories: true,
  diffMaxPages: 0,
  diffPageHeight: 3400,
  maxListed: 50,
  subscribePermission: "admin",
  startupCheck: true,
  maxRetry: 3,
  sendDelay: 1000
}

// ============================================================
// 读写
// ============================================================

function readYaml(file) {
  let raw
  try {
    raw = fs.readFileSync(file, "utf-8")
  } catch (err) {
    // 首次使用时用户配置不存在属正常状态，静默走默认值
    if (err.code !== "ENOENT") logger.warn(`[nanoka] 读取配置失败 ${file}: ${err.message}`)
    return {}
  }
  try {
    const data = YAML.parse(raw)
    return isPlainObject(data) ? data : {}
  } catch (err) {
    logger.warn(`[nanoka] 配置文件解析失败，暂按默认值运行 ${file}: ${err.message}`)
    return {}
  }
}

/** 把 { "notify.merge": true, groups: [] } 展开成嵌套对象 */
function expandDotPaths(patch) {
  const out = {}
  for (const [key, value] of Object.entries(patch || {})) {
    if (!key.includes(".")) {
      out[key] = value
      continue
    }
    const parts = key.split(".")
    let cursor = out
    for (const part of parts.slice(0, -1)) {
      if (!isPlainObject(cursor[part])) cursor[part] = {}
      cursor = cursor[part]
    }
    cursor[parts.at(-1)] = value
  }
  return out
}

// ============================================================
// 规范化
// ============================================================

const clampNumber = (value, min, max, fallback) => {
  const num = Number(value)
  return Number.isFinite(num) ? Math.min(Math.max(num, min), max) : fallback
}

/** 群号 / QQ 号列表：去空、去重，保留原有类型（数字仍是数字） */
function normalizeIdList(list) {
  if (!Array.isArray(list)) return []
  const seen = new Set()
  const out = []
  for (const value of list) {
    if (value === null || value === undefined) continue
    const text = String(value).trim()
    if (!text || text === "null" || text === "undefined" || seen.has(text)) continue
    seen.add(text)
    out.push(typeof value === "number" ? value : text)
  }
  return out
}

function normalize(cfg) {
  const out = { ...cfg }
  out.checkInterval = INTERVALS.includes(Number(out.checkInterval)) ? Number(out.checkInterval) : DEFAULT_INTERVAL
  out.language = out.language === "en" ? "en" : "zh"
  out.groups = normalizeIdList(out.groups)
  out.friends = normalizeIdList(out.friends)
  out.notify = { ...FALLBACK.notify, ...(isPlainObject(out.notify) ? out.notify : {}) }
  out.notifyCharacterVariants = out.notifyCharacterVariants === true
  out.notifyBeyondWeapon = out.notifyBeyondWeapon === true
  out.diffIgnoreSections = Array.isArray(out.diffIgnoreSections)
    ? out.diffIgnoreSections.filter(item => typeof item === "string" && item)
    : []
  out.maxListed = Math.round(clampNumber(out.maxListed, 3, 50, 50))
  out.splitByCategory = out.splitByCategory !== false
  out.diffSkipQuotes = out.diffSkipQuotes !== false
  out.diffSkipStories = out.diffSkipStories !== false
  out.diffMaxPages = Math.round(clampNumber(out.diffMaxPages, 0, 40, 0))
  out.diffPageHeight = Math.round(clampNumber(out.diffPageHeight, 2000, 8000, 3400))
  out.subscribePermission = PERMISSIONS.includes(out.subscribePermission) ? out.subscribePermission : "admin"
  out.startupCheck = out.startupCheck !== false
  out.maxRetry = Math.round(clampNumber(out.maxRetry, 0, 10, 3))
  out.sendDelay = Math.round(clampNumber(out.sendDelay, 0, 60000, 1000))
  return out
}

// ============================================================
// 对外接口
// ============================================================

export default class Config {
  /** 读取合并后的完整配置。每次都读文件，保证锅巴面板 / 指令改完立即生效 */
  static get() {
    return normalize(deepMerge(FALLBACK, deepMerge(readYaml(DEFAULT_FILE), readYaml(USER_FILE))))
  }

  /** 合并写入用户配置，返回写入后的完整配置 */
  static set(patch) {
    const next = deepMerge(readYaml(USER_FILE), expandDotPaths(patch))
    try {
      atomicWrite(USER_FILE, YAML.stringify(next, { lineWidth: 0 }))
    } catch (err) {
      logger.error(`[nanoka] 写入配置失败: ${err.message}`)
      throw err
    }
    return this.get()
  }

  /** 检查间隔 → node-schedule 的 6 段 cron 表达式 */
  static buildCron(minutes = DEFAULT_INTERVAL) {
    const value = INTERVALS.includes(Number(minutes)) ? Number(minutes) : DEFAULT_INTERVAL
    return value < 60 ? `0 */${value} * * * *` : `0 0 */${value / 60} * * *`
  }
}
