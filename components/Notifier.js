/* global Bot, logger, segment */

/**
 * 推送
 *
 * 推送内容以「文本 + 图标名」的形式进入队列（可落盘），发送时才去取图片，
 * 所以重启后待发的推送还在，某张图取不到也只少那张图、不影响文字。
 *
 * 内容若带有 detail（结构化详情数据），发送时用框架自带的 puppeteer 渲染成
 * 多张详情图（每个角色一张、每把武器一张、圣遗物一张、改动明细一张）；
 * 渲染失败自动退回 detailText（文字要点），不影响发送。
 *
 * 发送拆条：详情图与文字逐条独立发送（官方接口实测无主动消息次数限制；
 * 若账号有配额限制，可调大 sendDelay 并改回合并模式）。失败按「第几条
 * 内容的第几段」续发，不会重发已发出去的部分。
 */
import fs from "fs"
import path from "path"
import { fileURLToPath } from "url"
import Config from "./Config.js"
import { getIcon } from "./NanokaApi.js"
import { loadState, recordPush, saveState } from "./State.js"

const SEND_TIMEOUT = 60 * 1000
/** 图标在原生 markdown 里的显示尺寸（像素），不指定的话 QQBot 会按原图大小展示 */
const ICON_SIZE = 88
/** 单张详情图渲染超时；超时或出错都退回文字要点 */
const DETAIL_RENDER_TIMEOUT = 90 * 1000

const DETAIL_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "resources", "detail")

/** miao-plugin 自带的原神风格字体（存在才注入，不存在回退系统字体） */
const FONT_FILES = [
  { file: "HYWH-65W.ttf", family: "HYWh" },
  { file: "tttgbnumber.ttf", family: "YunzaiNum" }
]

let fontCssCache = null

/** 生成 @font-face CSS；miao-plugin 不在时返回空串（模板回退系统字体） */
export function buildFontCss() {
  if (fontCssCache !== null) return fontCssCache
  const pluginsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "plugins")
  let css = ""
  for (const { file, family } of FONT_FILES) {
    const full = path.join(pluginsDir, "miao-plugin", "resources", "common", "font", file)
    if (fs.existsSync(full)) {
      css += `@font-face{font-family:"${family}";src:url("file:///${full.replace(/\\/g, "/")}");}`
    }
  }
  fontCssCache = css
  return css
}

let flushing = null

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const describeTarget = target => (target.type === "group" ? `群 ${target.id}` : `私聊 ${target.id}`)

// ============================================================
// 发送
// ============================================================

/** 是否已有至少一个账号连上适配器 */
export function isBotReady() {
  try {
    return Array.isArray(Bot.uin) && Bot.uin.length > 0 && Object.keys(Bot.bots || {}).length > 0
  } catch {
    return false
  }
}

/**
 * 用框架自带的 puppeteer 渲染一张详情图。
 * 框架没有渲染器 / Chrome 时返回 null（调用方退回文字），不抛错。
 */
async function shot(tplName, data, saveId) {
  const puppeteer = (await import("../../../lib/puppeteer/puppeteer.js")).default
  // 渲染器的模板上下文就是传入的 data 对象本身，业务字段平铺在顶层
  const image = await puppeteer.screenshot(`gi-nanoka-plugin-${tplName}`, {
    ...data,
    saveId,
    imgType: "png",
    tplFile: path.join(DETAIL_DIR, `${tplName}.html`)
  })
  return image || null
}

/** 模板共用的静态标签（预渲染字符串；detail 要 JSON 落盘，不能带函数） */
const pickLabels = detail => {
  const out = {}
  for (const [key, value] of Object.entries(detail || {})) {
    if (key.startsWith("label")) out[key] = value
  }
  return out
}

/**
 * 渲染全部详情图：
 *   · 每个新增角色一张图（天赋 / 固有天赋 / 命之座完整展开）
 *   · 每把新增武器一张图（含精炼 1~5 全部效果）
 *   · 新增圣遗物合一张图
 *   · 版本对比按内容分页，每页一张图（旧版本 | 新版本 两栏）
 * 框架没有渲染器 / Chrome 时返回 []（调用方退回文字），不抛错。
 */
export async function renderDetailImages(detail) {
  if (!detail) return []
  const labels = pickLabels(detail)
  const images = []
  try {
    const puppeteer = (await import("../../../lib/puppeteer/puppeteer.js")).default
    if (!puppeteer?.screenshot) return []
    const fontCss = buildFontCss()
    const shotWithTimeout = async (tplName, data, saveId) => {
      const image = await Promise.race([
        shot(tplName, { ...labels, fontCss, ...data }, saveId),
        new Promise((_, reject) => setTimeout(() => reject(new Error("渲染超时")), DETAIL_RENDER_TIMEOUT))
      ])
      if (image) images.push(image)
    }

    for (const c of detail.characters || []) await shotWithTimeout("character", { c }, `c${c.id}`)
    for (const w of detail.weapons || []) await shotWithTimeout("weapon", { w }, `w${w.id}`)
    if ((detail.artifacts || []).length > 0) {
      await shotWithTimeout("artifacts", { artifacts: detail.artifacts, sectionTitle: detail.newTitleArtifact, generatedAt: detail.generatedAt }, "artifacts")
    }
    // 版本对比：每页一张图（旧版本 / 新版本 两栏），页数由内容高度决定
    for (const page of detail.diff?.pages || []) {
      await shotWithTimeout("diff", { page, labels: detail.diff.labels }, "d" + page.index)
    }
    if ((detail.changed || []).length > 0) {
      await shotWithTimeout("changes", {
        changed: detail.changed,
        changedTitle: detail.changedTitle,
        generatedAt: detail.generatedAt,
        changedTruncatedText: detail.changedTruncatedText
      }, "changes")
    }
  } catch (error) {
    if (images.length === 0) {
      logger.warn(`[nanoka] 详情图渲染失败，改用文字要点：${error.message}`)
      return []
    }
    logger.warn(`[nanoka] 部分详情图渲染失败（已出 ${images.length} 张）：${error.message}`)
  }
  return images
}

/**
 * 把一条推送内容转成消息段：详情长图（可选，多张）→ 图标 → 文字。
 * 原生 markdown 下多张图与文字在同一条消息里，不额外消耗主动消息配额。
 * @returns {string|Array} 没有图片时直接返回文本
 */
export async function buildMessage(content, { withImage = true } = {}) {
  const images = []

  // 详情长图：成功时取代一排小图标（信息更全），失败时退回文字要点
  let text = content.text || ""
  if (content.detail) {
    if (withImage) {
      const detailImages = await renderDetailImages(content.detail)
      if (detailImages.length > 0) {
        images.push(...detailImages)
      } else if (content.detailText) {
        text = `${text}\n\n${content.detailText}`
      }
    } else if (content.detailText) {
      text = `${text}\n\n${content.detailText}`
    }
  }

  if (withImage && !images.length) {
    for (const raw of Array.isArray(content.icons) ? content.icons : []) {
      const spec = typeof raw === "string" ? { icon: raw } : (raw || {})
      const buffer = spec.icon ? await getIcon(spec.icon) : null
      if (!buffer) continue
      // width / height 只对 QQBot 原生 markdown 有意义，其余适配器会忽略
      images.push({
        ...segment.image(buffer, `${spec.icon}.webp`),
        width: spec.width || ICON_SIZE,
        height: spec.height || ICON_SIZE
      })
    }
  }

  return images.length === 0 ? text : [...images, text]
}

/** 从适配器的返回值里识别失败：QQBot 不抛异常，而是把错误放进 result.error */
function sendFailure(result) {
  if (result === false) return "适配器返回发送失败"
  if (!result || typeof result !== "object") return null
  const errors = Array.isArray(result.error) ? result.error : []
  if (errors.length > 0) {
    const first = errors[0] || {}
    const detail = typeof first === "string" ? first : (first.message || first.err || JSON.stringify(first))
    return `接口报错：${String(detail).slice(0, 200)}`
  }
  if (Array.isArray(result.message_id) && result.message_id.length === 0 &&
    Array.isArray(result.data) && result.data.length === 0) {
    return "接口没有返回消息 ID"
  }
  return null
}

function withTimeout(promise, ms) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("发送超时")), ms)
    })
  ]).finally(() => clearTimeout(timer))
}

async function sendOne(target, message) {
  const picked = target.type === "group" ? Bot.pickGroup(target.id) : Bot.pickFriend(target.id)
  const failure = sendFailure(await withTimeout(picked.sendMsg(message), SEND_TIMEOUT))
  if (failure) throw new Error(failure)
}

// ============================================================
// 队列
// ============================================================

/**
 * 把一次更新的推送内容放入队列
 * @param payload { key, title, contents: [{ text, icons }] }
 * @returns 是否成功入队
 */
export function enqueue(payload) {
  const state = loadState()
  const { key, title, contents } = payload
  if (!Array.isArray(contents) || contents.length === 0) return false
  if (state.pushed[key]) return false
  if (state.queue.some(item => item.key === key)) return false

  const cfg = Config.get()
  const targets = [
    ...cfg.groups.map(id => ({ type: "group", id, next: 0 })),
    ...cfg.friends.map(id => ({ type: "friend", id, next: 0 }))
  ]
  if (targets.length === 0) {
    logger.mark(`[nanoka] 检测到更新但没有订阅群 / 私聊，暂不推送：${title}`)
    return false
  }
  state.queue.push({ key, title, createdAt: Date.now(), attempts: 0, contents, targets })
  return true
}

/**
 * 发送队列里的全部推送。同一时刻只会跑一轮，重复调用会拿到同一个 Promise。
 * @returns { sent, pending, noBot }
 */
export function flushQueue() {
  if (flushing) return flushing
  flushing = (async () => {
    const state = loadState()
    if (state.queue.length === 0) return { sent: 0, pending: 0, noBot: false }
    if (!isBotReady()) {
      logger.warn(`[nanoka] 还没有已连接的 Bot，${state.queue.length} 条推送暂缓，上线后自动补发`)
      return { sent: 0, pending: state.queue.length, noBot: true }
    }

    const cfg = Config.get()
    const maxAttempts = cfg.maxRetry + 1
    let sent = 0

    for (const item of [...state.queue]) {
      item.attempts = (item.attempts || 0) + 1
      for (const target of item.targets) {
        let failed = false
        while (target.next < item.contents.length) {
          let segments
          try {
            const message = await buildMessage(item.contents[target.next], { withImage: cfg.notify.withImage })
            // 拆条发送：详情图与文字各自成一条消息，图和文字之间不会挤在一起
            segments = Array.isArray(message) ? message : [message]
          } catch (error) {
            logger.error(`[nanoka] 组装推送失败 ${describeTarget(target)}「${item.title}」: ${error.message}`)
            failed = true
            break
          }
          // 按段续发（target.seg 记录这条内容已发到第几段）
          while ((target.seg || 0) < segments.length) {
            try {
              await sendOne(target, segments[target.seg || 0])
            } catch (error) {
              logger.error(`[nanoka] 推送失败 ${describeTarget(target)}「${item.title}」第 ${(target.seg || 0) + 1} 条: ${error.message}`)
              failed = true
              break
            }
            target.seg = (target.seg || 0) + 1
            sent++
            await sleep(cfg.sendDelay)
          }
          if (target.seg >= segments.length) {
            target.seg = 0
            target.next++
          } else {
            failed = true
            break
          }
        }
        if (!failed && target.next >= item.contents.length) {
          logger.mark(`[nanoka] 已推送 ${describeTarget(target)}：${item.title}`)
        }
      }

      item.targets = item.targets.filter(target => target.next < item.contents.length)
      const done = item.targets.length === 0
      if (done || item.attempts >= maxAttempts) {
        state.queue = state.queue.filter(queueItem => queueItem !== item)
        recordPush(item.key, item.title, done)
        if (!done) {
          logger.error(`[nanoka] 推送「${item.title}」重试 ${item.attempts - 1} 次后仍失败，已放弃（${item.targets.map(describeTarget).join("、")}）`)
        }
      }
      saveState()
    }
    return { sent, pending: state.queue.length, noBot: false }
  })().finally(() => {
    flushing = null
  })
  return flushing
}
