/* global logger */
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { buildFontCss } from "./Notifier.js"

const ROOT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const HELP_DIR = path.join(ROOT_DIR, "resources", "help")
const PKG_FILE = path.join(ROOT_DIR, "package.json")

const HELP_BACKGROUNDS = [
  "https://t.alcy.cc/pc",
  "https://t.alcy.cc/ysz"
]

const svg = inner => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>'
const ICONS = {
  download: svg('<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 19h16"/>'),
  scan: svg('<path d="M4 8V5a1 1 0 0 1 1-1h3"/><path d="M16 4h3a1 1 0 0 1 1 1v3"/><path d="M20 16v3a1 1 0 0 1-1 1h-3"/><path d="M8 20H5a1 1 0 0 1-1-1v-3"/><rect x="9" y="9" width="6" height="6" rx="1"/>'),
  select: svg('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/>'),
  refresh: svg('<path d="M20 11a8 8 0 0 0-14.9-3"/><path d="M4 5v4h4"/><path d="M4 13a8 8 0 0 0 14.9 3"/><path d="M20 19v-4h-4"/>'),
  chart: svg('<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M21 20H3"/>'),
  user: svg('<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>'),
  swap: svg('<path d="M4 8h14l-3-3"/><path d="M20 16H6l3 3"/>'),
  trash: svg('<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v5"/><path d="M14 11v5"/>'),
  help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4.2 1.8c-.9.7-1.7 1.2-1.7 2.4"/><circle cx="12" cy="17" r=".8" fill="currentColor" stroke="none"/>'),
  search: svg('<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>'),
  book: svg('<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M4 5.5V21"/><path d="M9 7h7"/><path d="M9 11h5"/>'),
  spark: svg('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>'),
  flask: svg('<path d="M9 3h6"/><path d="M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9V3"/><path d="M7.5 15h9"/>'),
  bell: svg('<path d="M6 17h12l-1.5-2.5V10a4.5 4.5 0 0 0-9 0v4.5z"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
  bellOff: svg('<path d="M4 4l16 16"/><path d="M7 17h11l-1.5-2.5V10a4.5 4.5 0 0 0-7.8-3.1"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
  activity: svg('<path d="M3 12h4l2.5-7 4 14 2.5-7h5"/>'),
  send: svg('<path d="M21 3 10 14"/><path d="M21 3 14 21l-4-7-7-4z"/>'),
  users: svg('<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 6a3 3 0 0 1 0 6"/><path d="M18 20a5 5 0 0 0-2-4"/>'),
  star: svg('<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>'),
  layers: svg('<path d="M12 3 3 8l9 5 9-5z"/><path d="m3 12 9 5 9-5"/><path d="m3 16 9 5 9-5"/>'),
  target: svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/><circle cx="12" cy="12" r=".8" fill="currentColor" stroke="none"/>'),
  globe: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18"/><path d="M12 3a14 14 0 0 0 0 18"/>'),
  tag: svg('<path d="M4 12V5a1 1 0 0 1 1-1h7l8 8-8 8z"/><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"/>'),
  sliders: svg('<path d="M4 7h10"/><path d="M18 7h2"/><circle cx="16" cy="7" r="2"/><path d="M4 17h2"/><path d="M10 17h10"/><circle cx="8" cy="17" r="2"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  upgrade: svg('<path d="M12 20V6"/><path d="m6 12 6-6 6 6"/><path d="M4 21h16"/>'),
  card: svg('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18"/><path d="M7 15h4"/>'),
  gamepad: svg('<rect x="3" y="8" width="18" height="10" rx="4"/><path d="M8 11v4"/><path d="M6 13h4"/><circle cx="15.5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="18" cy="14" r="1" fill="currentColor" stroke="none"/>'),
  gift: svg('<rect x="4" y="9" width="16" height="11" rx="2"/><path d="M12 9v11"/><path d="M4 13h16"/><path d="M12 9c-3 0-4-2-3-3s3 0 3 3c0-3 2-4 3-3s0 3-3 3z"/>'),
  calendar: svg('<rect x="3.5" y="5" width="17" height="16" rx="3"/><path d="M8 3v4"/><path d="M16 3v4"/><path d="M3.5 10h17"/>'),
  hash: svg('<path d="M9 3 7 21"/><path d="M17 3l-2 18"/><path d="M4 9h17"/><path d="M3 15h17"/>'),
  toggleOn: svg('<rect x="3" y="7" width="18" height="10" rx="5"/><circle cx="16" cy="12" r="2.5"/>'),
  toggleOff: svg('<rect x="3" y="7" width="18" height="10" rx="5"/><circle cx="8" cy="12" r="2.5"/>'),
  list: svg('<path d="M8 6h12"/><path d="M8 12h12"/><path d="M8 18h12"/><circle cx="4" cy="6" r="1" fill="currentColor" stroke="none"/><circle cx="4" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="4" cy="18" r="1" fill="currentColor" stroke="none"/>'),
  xCircle: svg('<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6"/><path d="m15 9-6 6"/>'),
  key: svg('<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9"/><path d="m16 7 3 3"/><path d="m19 4 2 2"/>'),
  undo: svg('<path d="M9 7H4V2"/><path d="M4 7a8 8 0 1 1 1.5 8.5"/>'),
  link: svg('<path d="M10 14a4 4 0 0 1 0-6l2-2a4 4 0 0 1 6 6l-1 1"/><path d="M14 10a4 4 0 0 1 0 6l-2 2a4 4 0 0 1-6-6l1-1"/>'),
  shield: svg('<path d="M12 3l7 3v5c0 4.5-2.8 8-7 10-4.2-2-7-5.5-7-10V6z"/><path d="m9 12 2 2 4-4"/>')
}

let cachedVersion = ""
let cachedLensMap = null

function getPluginVersion() {
  if (cachedVersion) return cachedVersion
  try {
    const pkg = JSON.parse(fs.readFileSync(PKG_FILE, "utf8"))
    cachedVersion = pkg.version || "5.2.0"
  } catch {
    cachedVersion = "5.2.0"
  }
  return cachedVersion
}

function getLensMap() {
  if (cachedLensMap !== null) return cachedLensMap
  try {
    const file = path.join(HELP_DIR, "lens-map.jpg")
    cachedLensMap = "data:image/jpeg;base64," + fs.readFileSync(file).toString("base64")
  } catch {
    cachedLensMap = ""
  }
  return cachedLensMap
}

export function buildHelpSections() {
  return [
    {
      title: "快速开始",
      items: [
        { icon: ICONS.book, tone: "blue", command: "#查看图鉴 <名称>", desc: "查看角色立绘、90 级面板、天赋与命之座；武器 / 圣遗物详情图" },
        { icon: ICONS.search, tone: "cyan", command: "#查询图鉴 <关键字>", desc: "模糊搜索全部图鉴，返回最贴近的 3 个结果" },
        { icon: ICONS.help, tone: "indigo", command: "#图鉴帮助", desc: "查看本帮助图片" }
      ]
    },
    {
      title: "详情与更新",
      items: [
        { icon: ICONS.spark, tone: "pink", command: "#查看精N <武器名>", desc: "查看武器精炼 N（1~5）的详细效果" },
        { icon: ICONS.refresh, tone: "violet", command: "#查看最新更新", desc: "查看最近一次数据更新与旧版本 / 新版本对比图" },
        { icon: ICONS.flask, tone: "amber", command: "#测试服新内容", desc: "查看测试服相对正式服的新增角色、武器与圣遗物" }
      ]
    },
    {
      title: "订阅与推送",
      items: [
        { icon: ICONS.bell, tone: "teal", command: "#订阅图鉴更新", desc: "订阅本群更新推送；主人私聊发送则订阅私聊" },
        { icon: ICONS.bellOff, tone: "rose", command: "#取消订阅图鉴更新", desc: "取消当前群 / 私聊的更新推送订阅" },
        { icon: ICONS.activity, tone: "indigo", command: "#图鉴推送状态", desc: "查看数据版本、订阅列表与最近推送记录" }
      ]
    },
    {
      title: "主人管理",
      items: [
        { icon: ICONS.refresh, tone: "blue", command: "#图鉴检查更新", desc: "立即手动检查一次图鉴数据更新" },
        { icon: ICONS.send, tone: "amber", command: "#图鉴推送测试", desc: "向已订阅目标试发一条推送" },
        { icon: ICONS.users, tone: "violet", command: "#图鉴群列表", desc: "查看已订阅的群聊与私聊列表" }
      ]
    }
  ]
}

export function buildHelpText() {
  return [
    "【gi-nanoka 测试服图鉴更新】",
    "· #查看图鉴 <名称> — 角色 / 武器 / 圣遗物详情图",
    "· #查询图鉴 <关键字> — 模糊搜索图鉴，返回最贴近的 3 个结果",
    "· #查看精N <武器名> — 武器精炼 N（1~5）详情",
    "· #查看最新更新 — 最近一次数据更新与版本对比图",
    "· #测试服新内容 — 测试服相对正式服的新增内容",
    "· #订阅图鉴更新 / #取消订阅图鉴更新 — 订阅或取消更新推送",
    "· #图鉴推送状态 — 数据版本、订阅列表与最近推送记录",
    "· #图鉴检查更新 / #图鉴推送测试 / #图鉴群列表 — 主人指令",
    "· #图鉴帮助 — 查看本帮助图片"
  ].join("\n")
}

export function buildHelpTemplateData() {
  const version = getPluginVersion()
  const backgroundUrl = HELP_BACKGROUNDS[Math.floor(Math.random() * HELP_BACKGROUNDS.length)]
  return {
    version,
    title: "测试服图鉴更新",
    backgroundUrl,
    lensMap: getLensMap(),
    sections: buildHelpSections(),
    footerTitle: "数据来自 gi.nanoka.cc",
    footerDesc: "纯 Node 拉取 · 无需 Python / Chrome · 详情图由 Yunzai 渲染，失败时自动退回文字卡片",
    fontCss: buildFontCss(),
    tplFile: path.join(HELP_DIR, "help.html"),
    saveId: `nanoka_help_${Date.now()}`,
    imgType: "png"
  }
}

export async function renderHelpSegment() {
  try {
    const puppeteer = (await import("../../../lib/puppeteer/puppeteer.js")).default
    const img = await puppeteer.screenshot("gi-nanoka-plugin-help", buildHelpTemplateData())
    if (img) return img
    throw new Error("渲染结果为空")
  } catch (err) {
    logger.warn(`[nanoka] 帮助图片渲染失败，已退回文字：${err?.message || err}`)
    return null
  }
}

export async function replyHelp(e) {
  const img = await renderHelpSegment()
  if (img) return e.reply(img, true)
  return e.reply(buildHelpText(), true)
}
