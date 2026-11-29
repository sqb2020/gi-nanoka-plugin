/* global logger */

/**
 * gi.nanoka.cc 的 CDN 客户端
 *
 * 网站数据全部由 static.nanoka.cc 以 JSON 形式公开提供，这里直接读取，
 * 不解析 HTML、也不需要浏览器：
 *   manifest.json                       → gi.latest / gi.live / gi.available / gi.new
 *   gi/{版本}/{角色|武器|圣遗物}.json     → 图鉴清单（名称、星级、图标名……）
 *   gi/{版本}/diff/{语言}.json           → 上一版本 → 本版本的变更清单
 *   gi/{版本}/{语言}/{分类}/{id}.json     → 单个条目的详情
 *   assets/gi/{图标名}.webp              → 图标 / 立绘
 */

// ============================================================
// 常量
// ============================================================
export const SITE_BASE = "https://gi.nanoka.cc"
export const MANIFEST_URL = "https://static.nanoka.cc/manifest.json"
export const API_BASE = "https://static.nanoka.cc/gi"
export const ASSET_BASE = "https://static.nanoka.cc/assets/gi"
export const ENTITIES = ["character", "weapon", "artifact"]

/** 版本号 / 条目 ID 的合法形式，拼 URL 前校验，杜绝把脏数据带进请求地址 */
const VERSION_RE = /^[0-9A-Za-z.+_-]+$/
const ID_RE = /^[0-9A-Za-z._-]+$/
const ICON_RE = /^[A-Za-z0-9_-]+$/
const LANGS = ["zh", "en"]

const USER_AGENT = "gi-nanoka-plugin/1.0 (TRSS-Yunzai)"
const DEFAULT_TIMEOUT = 15000
const DEFAULT_RETRIES = 2
const MAX_JSON_CACHE = 200
const MAX_ICON_CACHE = 300
/** 图标取不到时先记一段时间，避免同一条推送里反复请求同一个坏地址 */
const ICON_NEGATIVE_TTL = 10 * 60 * 1000
const MAX_ICON_BYTES = 4 * 1024 * 1024

const jsonCache = new Map()
const iconCache = new Map()

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function trimCache(map, max) {
  while (map.size > max) map.delete(map.keys().next().value)
}

// ============================================================
// 请求
// ============================================================

/** 单个 HTTP 请求，带超时；网络错误 / 5xx / 429 会退避重试，其余 4xx 直接失败 */
async function request(url, { timeout = DEFAULT_TIMEOUT, retries = DEFAULT_RETRIES, type = "json" } = {}) {
  let lastError
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeout)
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          "User-Agent": USER_AGENT,
          Accept: type === "json" ? "application/json" : "image/*"
        }
      })
      if (!res.ok) {
        await res.body?.cancel?.().catch(() => {})
        const error = new Error(`HTTP ${res.status}`)
        error.status = res.status
        throw error
      }
      if (type === "json") {
        const data = await res.json()
        if (data === null || typeof data !== "object") throw new Error("响应不是 JSON 对象")
        return data
      }
      const buffer = Buffer.from(await res.arrayBuffer())
      if (buffer.length === 0) throw new Error("响应为空")
      if (buffer.length > MAX_ICON_BYTES) throw new Error(`文件过大 ${(buffer.length / 1048576).toFixed(1)}MB`)
      return buffer
    } catch (error) {
      lastError = error
      // 地址本身不对（多为旧版本已被 CDN 清理），重试没有意义
      if (error.status && error.status !== 429 && error.status !== 408 && error.status < 500) throw error
      if (attempt < retries) await sleep(1000 * (attempt + 1))
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastError
}

/**
 * 取 JSON 并做内存缓存
 * @param maxAge 复用缓存的毫秒数，0 表示每次都请求
 * @param fresh  忽略缓存强制刷新（更新检查用），结果仍会写回缓存供查询指令复用
 */
async function fetchJson(url, { maxAge = 0, fresh = false, timeout, retries } = {}) {
  const hit = jsonCache.get(url)
  if (!fresh && hit && Date.now() - hit.at < maxAge) return hit.data
  const data = await request(url, { timeout, retries })
  jsonCache.delete(url)
  jsonCache.set(url, { at: Date.now(), data })
  trimCache(jsonCache, MAX_JSON_CACHE)
  return data
}

// ============================================================
// 对外接口
// ============================================================

export function getGi(manifest) {
  const gi = manifest?.gi
  return gi && typeof gi === "object" ? gi : null
}

export const getManifest = (opts = {}) => fetchJson(MANIFEST_URL, { maxAge: 5 * 60 * 1000, ...opts })

export const categoryUrl = (version, entity) => `${API_BASE}/${version}/${entity}.json`

/** 某版本的分类清单：{ id: 条目 } */
export async function getCategory(version, entity, opts = {}) {
  if (!VERSION_RE.test(String(version))) throw new Error(`非法版本号：${version}`)
  if (!ENTITIES.includes(entity)) throw new Error(`未知分类：${entity}`)
  return fetchJson(categoryUrl(version, entity), { maxAge: 30 * 60 * 1000, ...opts })
}

export const diffUrl = (version, lang) => `${API_BASE}/${version}/diff/${lang}.json`

/** 上一版本 → {version} 的变更清单；该版本没有清单（404）时返回 null */
export async function getDiff(version, lang = "zh", opts = {}) {
  const url = diffUrl(version, lang)
  try {
    const data = await fetchJson(url, { maxAge: 60 * 60 * 1000, ...opts })
    return data && typeof data === "object" ? data : null
  } catch (error) {
    if (error.status === 404 || error.status === 410) return null
    throw error
  }
}

export const detailUrl = (entity, id, version, lang) =>
  `${API_BASE}/${version}/${lang}/${entity}/${id}.json`

/** 单个条目的详情；不存在（404）时返回 null */
export async function getDetail(entity, id, version, lang = "zh", opts = {}) {
  if (!ID_RE.test(String(id))) return null
  const url = detailUrl(entity, id, version, lang)
  try {
    return await fetchJson(url, { maxAge: 6 * 60 * 60 * 1000, ...opts })
  } catch (error) {
    if (error.status === 404 || error.status === 410) return null
    throw error
  }
}

export const assetUrl = icon => `${ASSET_BASE}/${icon}.webp`

/** 取图标 / 立绘的图片数据；取不到返回 null，调用方应照常发文字 */
export async function getIcon(icon) {
  const name = String(icon || "").trim()
  if (!ICON_RE.test(name)) return null

  const hit = iconCache.get(name)
  if (hit) {
    // 重新插入以维持「最近使用在末尾」，方便超限时淘汰
    iconCache.delete(name)
    iconCache.set(name, hit)
    if (hit.buffer) return hit.buffer
    if (Date.now() - hit.at < ICON_NEGATIVE_TTL) return null
  }

  try {
    const buffer = await request(assetUrl(name), { type: "image", timeout: 20 * 1000, retries: 1 })
    iconCache.set(name, { at: Date.now(), buffer })
    trimCache(iconCache, MAX_ICON_CACHE)
    return buffer
  } catch (error) {
    iconCache.set(name, { at: Date.now(), buffer: null })
    trimCache(iconCache, MAX_ICON_CACHE)
    logger.debug(`[nanoka] 图标获取失败 ${name}: ${error.message}`)
    return null
  }
}

/** 条目在网站上的详情页地址 */
export const pageUrl = (entity, id) => `${SITE_BASE}/${entity}/${id}`

/** 网站的版本对比页地址 */
export function diffPageUrl(from, to) {
  if (!from || !to) return `${SITE_BASE}/diff`
  return `${SITE_BASE}/diff?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
}

export { LANGS, VERSION_RE }
