/* global logger */

/**
 * 状态快照：记录「已经见过哪些条目、上次的数据版本是什么」，用于判断新增与版本变更
 *
 * 进程内只有一份（loadState 每次返回同一个对象），改动后调用 saveState 落盘。
 * 检测器与推送队列共用这一份，避免各自读盘再回写时互相覆盖。
 *
 * 全部落在 data/state.json，重启后依旧有效：
 *   known    各分类见过的全部 ID（只增不减，避免 CDN 偶发缺数据时把老条目误判成新增）
 *   latest   上次检查时的数据版本（gi.latest）
 *   live     上次检查时的正式服版本（gi.live）
 *   queue    待推送 / 推送失败待重试的内容
 *   pushed   已推送过的事件 key，防止重启后重复推送
 *   history  最近若干条推送记录，供 #图鉴推送状态 展示
 */
import fs from "fs"
import path from "path"
import { DATA_DIR, atomicWrite, isPlainObject } from "./Storage.js"
import { ENTITIES } from "./NanokaApi.js"

const STATE_PATH = path.join(DATA_DIR, "state.json")
const MAX_HISTORY = 20
const MAX_PUSHED = 200
const TARGET_TYPES = ["group", "friend"]

const asStringArray = list =>
  Array.isArray(list) ? [...new Set(list.filter(item => typeof item === "string" && item))] : []

function createDefault() {
  return {
    schema: 1,
    latest: "",
    live: "",
    known: { character: [], weapon: [], artifact: [] },
    lastCheck: 0,
    lastChange: 0,
    queue: [],
    pushed: {},
    history: []
  }
}

/** 丢弃结构不完整的队列项，避免一条坏数据卡死整个队列 */
function normalizeQueueItem(item) {
  const contents = Array.isArray(item.contents)
    ? item.contents.filter(content => isPlainObject(content) && typeof content.text === "string" && content.text)
    : []
  const targets = Array.isArray(item.targets)
    ? item.targets
      .filter(target => isPlainObject(target) && TARGET_TYPES.includes(target.type) &&
        ["string", "number"].includes(typeof target.id) && String(target.id))
      .map(target => ({
        type: target.type,
        id: target.id,
        next: Math.max(0, Number(target.next) || 0),
        // 拆条发送：记录这条内容已发到第几段，重启续发不重发已发部分
        seg: Math.max(0, Number(target.seg) || 0)
      }))
    : []
  if (typeof item.key !== "string" || !item.key || contents.length === 0 || targets.length === 0) return null
  return {
    key: item.key,
    title: typeof item.title === "string" ? item.title : "",
    createdAt: Number(item.createdAt) || Date.now(),
    attempts: Math.max(0, Number(item.attempts) || 0),
    contents: contents.map(content => ({
      text: content.text,
      icons: Array.isArray(content.icons) ? content.icons.filter(icon => typeof icon === "string" && icon) : [],
      // 详情长图数据（对象）与文字要点兜底；重启后补发时仍然带上
      detailText: typeof content.detailText === "string" ? content.detailText : "",
      detail: isPlainObject(content.detail) ? content.detail : null
    })),
    targets
  }
}

function readState() {
  const state = createDefault()
  let saved = null
  try {
    saved = JSON.parse(fs.readFileSync(STATE_PATH, "utf-8"))
  } catch (err) {
    if (err.code !== "ENOENT") logger.warn(`[nanoka] 状态文件读取失败，按首次运行处理: ${err.message}`)
  }
  if (!isPlainObject(saved)) return state

  state.latest = typeof saved.latest === "string" ? saved.latest : ""
  state.live = typeof saved.live === "string" ? saved.live : ""
  state.lastCheck = Number(saved.lastCheck) || 0
  state.lastChange = Number(saved.lastChange) || 0
  for (const entity of ENTITIES) state.known[entity] = asStringArray(saved.known?.[entity])
  state.queue = Array.isArray(saved.queue) ? saved.queue.map(normalizeQueueItem).filter(Boolean) : []
  state.pushed = isPlainObject(saved.pushed) ? saved.pushed : {}
  state.history = Array.isArray(saved.history) ? saved.history.filter(isPlainObject).slice(0, MAX_HISTORY) : []
  return state
}

let current = null

/** 取进程内共享的状态对象，首次调用时从 data/state.json 读入 */
export function loadState() {
  current ??= readState()
  return current
}

/** 把当前状态写回 data/state.json */
export function saveState() {
  if (!current) return
  // pushed 按时间戳只保留最近的一部分
  const keys = Object.keys(current.pushed)
  if (keys.length > MAX_PUSHED) {
    keys.sort((a, b) => (current.pushed[a] || 0) - (current.pushed[b] || 0))
    for (const key of keys.slice(0, keys.length - MAX_PUSHED)) delete current.pushed[key]
  }
  if (current.history.length > MAX_HISTORY) current.history.length = MAX_HISTORY
  try {
    atomicWrite(STATE_PATH, JSON.stringify(current, null, 2))
  } catch (err) {
    logger.error(`[nanoka] 状态文件写入失败: ${err.message}`)
    throw err
  }
}

/** 记一次推送结果（成功，或重试耗尽后放弃） */
export function recordPush(key, title, ok = true) {
  const state = loadState()
  state.pushed[key] = Date.now()
  state.history.unshift({ at: Date.now(), key, title: title || key, ok })
  return state
}

export const statePath = STATE_PATH
