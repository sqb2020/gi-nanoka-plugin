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
      kicker: "QUICK START · 3 COMMANDS",
      title: "快速开始",
      hint: "查询图鉴",
      items: [
        { badge: "查", tone: "blue", command: "#查看图鉴 <名称>", desc: "查看角色立绘、90 级面板、天赋与命之座；武器 / 圣遗物详情图" },
        { badge: "搜", tone: "cyan", command: "#查询图鉴 <关键字>", desc: "模糊搜索全部图鉴，返回最贴近的 3 个结果" },
        { badge: "助", tone: "slate", command: "#图鉴帮助", desc: "查看本帮助图片" }
      ]
    },
    {
      kicker: "DETAILS & UPDATES · 3 COMMANDS",
      title: "详情与更新",
      hint: "精炼 / 版本动态",
      items: [
        { badge: "精", tone: "pink", command: "#查看精N <武器名>", desc: "查看武器精炼 N（1~5）的详细效果" },
        { badge: "新", tone: "violet", command: "#查看最新更新", desc: "查看最近一次数据更新与旧版本 / 新版本对比图" },
        { badge: "测", tone: "amber", command: "#测试服新内容", desc: "查看测试服相对正式服的新增角色、武器与圣遗物" }
      ]
    },
    {
      kicker: "NOTIFY · 3 COMMANDS",
      title: "订阅与推送",
      hint: "自动通知",
      items: [
        { badge: "订", tone: "teal", command: "#订阅图鉴更新", desc: "订阅本群更新推送；主人私聊发送则订阅私聊" },
        { badge: "退", tone: "rose", command: "#取消订阅图鉴更新", desc: "取消当前群 / 私聊的更新推送订阅" },
        { badge: "态", tone: "indigo", command: "#图鉴推送状态", desc: "查看数据版本、订阅列表与最近推送记录" }
      ]
    },
    {
      kicker: "OWNER · 3 COMMANDS",
      title: "主人管理",
      hint: "仅限主人",
      items: [
        { badge: "检", tone: "blue", command: "#图鉴检查更新", desc: "立即手动检查一次图鉴数据更新" },
        { badge: "试", tone: "amber", command: "#图鉴推送测试", desc: "向已订阅目标试发一条推送" },
        { badge: "群", tone: "violet", command: "#图鉴群列表", desc: "查看已订阅的群聊与私聊列表" }
      ]
    }
  ]
}

export function buildHelpText() {
  return [
    "【gi-nanoka 图鉴助手】",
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
    kicker: "COMMAND HANDBOOK",
    title: "原神图鉴助手",
    subtitle: "角色 / 武器 / 圣遗物 · 更新推送",
    avatarText: "鉴",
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
