/* global Bot, logger, plugin */

/**
 * 图鉴更新推送
 *
 * 定时检查 gi.nanoka.cc 的 CDN，发现以下情况时推送到订阅群：
 *   · 新角色 / 新圣遗物 / 新武器
 *   · 测试服新版本（diff 更新）
 *   · 正式服新版本
 */
import Config from "../components/Config.js"
import {
  STARTUP_CATCHUP_MS,
  buildBetaNew,
  isChecking,
  runCheck
} from "../components/Detector.js"
import { buildDetailModel, buildNewDetails, renderDetailText } from "../components/Detail.js"
import { renderNewItems } from "../components/Diff.js"
import { buildMessage, flushQueue, isBotReady } from "../components/Notifier.js"
import { loadState } from "../components/State.js"
import { formatAgo, formatTime, versionTag } from "../components/Text.js"

/** 上线后等一会儿再补查，给适配器留出连接时间 */
const STARTUP_DELAY = 30 * 1000
/** 手动检查的最小间隔 */
const MANUAL_INTERVAL = 30 * 1000
const DENY_TEXT = {
  master: "暂无权限，只有主人才能操作",
  owner: "暂无权限，只有群主才能操作",
  admin: "暂无权限，只有群主或管理员才能操作"
}

// 加载器每条消息都会 new 一个新实例，跨消息的状态要放在模块级
let lastManual = 0

const sameId = (a, b) => String(a) === String(b)

/** 把检查结果翻译成给主人看的一段话 */
function describeResult(result) {
  if (!result) return "没有拿到检查结果，请查看日志"
  const lang = Config.get().language
  if (result.firstRun) {
    const total = Object.values(result.counts || {}).reduce((sum, count) => sum + count, 0)
    return [
      `已建立基线：数据版本 ${result.latest}，共收录 ${total} 个条目。`,
      "之后检测到新角色 / 新圣遗物 / 新武器 / 测试服新版本时会自动推送。"
    ].join("\n")
  }
  const lines = [`数据版本：${result.latest}（${versionTag(result.latest !== result.live, lang)}）`]
  if (!result.changed) {
    lines.push("本轮没有发现更新。")
    return lines.join("\n")
  }
  lines.push(`发现更新：${result.title}`)
  if (result.version) {
    lines.push(`版本对比：${result.version.from} → ${result.version.to}` +
      `，新增 ${result.version.added} 项，调整 ${result.version.changed} 项`)
  }
  for (const [entity, names] of Object.entries(result.newNames || {})) {
    if (names.length > 0) lines.push(`${entity}：${names.join("、")}`)
  }
  if (result.liveChanged) lines.push(`正式服版本：${result.liveChanged.from} → ${result.liveChanged.to}`)

  if (!result.queued) {
    lines.push("还没有订阅任何群 / 私聊，本次未推送。在群里发送 #订阅图鉴更新 即可订阅。")
  } else if (result.flushed?.noBot) {
    lines.push("暂时没有已连接的 Bot，上线后会自动补发。")
  } else if (result.flushed?.pending > 0) {
    lines.push(`部分目标发送失败，将在下一轮检查时重试（剩余 ${result.flushed.pending} 条）。`)
  } else {
    lines.push(`已推送到 ${result.flushed?.sent ?? 0} 个目标。`)
  }
  return lines.join("\n")
}

export class NanokaUpdater extends plugin {
  constructor() {
    const cfg = Config.get()
    super({
      name: "gi-nanoka-updater",
      dsc: "gi.nanoka.cc 图鉴更新推送",
      event: "message",
      priority: 500,
      task: [{
        name: "nanoka 图鉴更新检查",
        cron: Config.buildCron(cfg.checkInterval),
        fnc: () => this.checkTask()
      }],
      rule: [
        { reg: "^#订阅图鉴更新$", fnc: "subscribe" },
        { reg: "^#取消订阅图鉴更新$", fnc: "unsubscribe" },
        { reg: "^#图鉴推送状态$", fnc: "status" },
        { reg: "^#图鉴检查更新$", fnc: "checkNow", permission: "master" },
        { reg: "^#图鉴推送测试$", fnc: "testPush", permission: "master" },
        { reg: "^#图鉴群列表$", fnc: "groupList", permission: "master" }
      ]
    })
  }

  // ============================================================
  // 生命周期
  // ============================================================

  /** 上线后补查一次（停机期间错过的更新在这一轮补上），并在 Bot 重连时补发队列 */
  async init() {
    this.onOnline = () => this.scheduleStartupCheck()
    this.onConnect = () => {
      flushQueue().catch(error => logger.error(`[nanoka] 补发推送失败: ${error.message}`))
    }
    Bot.on("connect", this.onConnect)
    if (Bot.stat?.online === 2) this.onOnline()
    else Bot.once("online", this.onOnline)

    if (typeof this.addCleanup === "function") {
      this.addCleanup(async () => {
        clearTimeout(this.startupTimer)
        Bot.off("online", this.onOnline)
        Bot.off("connect", this.onConnect)
        // 等正在进行的检查收尾，避免卸载后还在改状态
        await (isChecking() || false)
      })
    }
  }

  scheduleStartupCheck() {
    clearTimeout(this.startupTimer)
    this.startupTimer = setTimeout(async () => {
      try {
        if (!Config.get().startupCheck) {
          await flushQueue()
        } else if (Date.now() - loadState().lastCheck < STARTUP_CATCHUP_MS) {
          // 刚查过（比如热重载），只补发队列
          await flushQueue()
        } else {
          await runCheck({ reason: "启动补查" })
        }
      } catch (error) {
        logger.error(`[nanoka] 启动补查失败: ${error.message}`)
      }
    }, STARTUP_DELAY)
  }

  async checkTask() {
    try {
      await runCheck({ reason: "定时" })
    } catch (error) {
      logger.error(`[nanoka] 定时检查失败: ${error.message}`)
    }
  }

  // ============================================================
  // 订阅管理
  // ============================================================

  /** 按配置的订阅权限判断；没权限时直接回复原因 */
  async checkSubscribePermission(e) {
    const level = Config.get().subscribePermission
    if (e.isMaster || level === "all") return true
    const isOwner = !!e.member?.is_owner
    const isAdmin = isOwner || !!e.member?.is_admin
    const allowed = level === "owner" ? isOwner : level === "admin" ? isAdmin : false
    if (!allowed) await e.reply(DENY_TEXT[level])
    return allowed
  }

  /** #订阅图鉴更新：群里发送订阅本群，主人私聊发送订阅私聊 */
  async subscribe() {
    const e = this.e
    const cfg = Config.get()

    if (e.isGroup) {
      if (!(await this.checkSubscribePermission(e))) return true
      if (cfg.groups.some(id => sameId(id, e.group_id))) {
        await e.reply("本群已经订阅过了，检测到更新会自动推送")
        return true
      }
      Config.set({ groups: [...cfg.groups, e.group_id] })
      logger.mark(`[nanoka] 群 ${e.group_id} 订阅更新推送`)
    } else {
      if (!e.isMaster) {
        await e.reply("私聊订阅仅限主人；群聊订阅请直接在对应的群里发送本指令")
        return true
      }
      if (cfg.friends.some(id => sameId(id, e.user_id))) {
        await e.reply("已经订阅过了，检测到更新会自动推送")
        return true
      }
      Config.set({ friends: [...cfg.friends, e.user_id] })
      logger.mark(`[nanoka] 私聊 ${e.user_id} 订阅更新推送`)
    }

    const state = loadState()
    const lang = cfg.language
    const version = state.latest ? `${state.latest}（${versionTag(state.latest !== state.live, lang)}）` : "等待首次检查"
    await e.reply([
      lang === "en" ? "✅ Subscribed!" : "✅ 订阅成功！",
      lang === "en"
        ? "New characters / artifacts / weapons and beta data updates will be pushed here."
        : "检测到新角色 / 新圣遗物 / 新武器 / 测试服新版本（diff 更新）时会推送到这里。",
      `${lang === "en" ? "Data version" : "数据版本"}：${version}`,
      lang === "en" ? "#图鉴推送状态 for details." : "发送 #图鉴推送状态 查看详情；主人可用 #图鉴推送测试 试发一条。"
    ].join("\n"))
    return true
  }

  /** #取消订阅图鉴更新 */
  async unsubscribe() {
    const e = this.e
    const cfg = Config.get()

    if (e.isGroup) {
      if (!(await this.checkSubscribePermission(e))) return true
      const groups = cfg.groups.filter(id => !sameId(id, e.group_id))
      if (groups.length === cfg.groups.length) {
        await e.reply("本群没有订阅过")
        return true
      }
      Config.set({ groups })
      logger.mark(`[nanoka] 群 ${e.group_id} 取消订阅`)
      await e.reply("已取消本群的图鉴更新推送")
    } else {
      if (!e.isMaster) {
        await e.reply("暂无权限，只有主人才能操作")
        return true
      }
      const friends = cfg.friends.filter(id => !sameId(id, e.user_id))
      if (friends.length === cfg.friends.length) {
        await e.reply("你没有订阅过")
        return true
      }
      Config.set({ friends })
      await e.reply("已取消私聊的图鉴更新推送")
    }
    return true
  }

  // ============================================================
  // 状态与手动操作
  // ============================================================

  /** #图鉴推送状态 */
  async status() {
    const e = this.e
    const cfg = Config.get()
    const state = loadState()
    const lang = cfg.language
    const zh = lang !== "en"
    const lastCheck = state.lastCheck
      ? `${formatAgo(state.lastCheck)}（${formatTime(state.lastCheck)}）`
      : (zh ? "尚未检查" : "not yet")

    const lines = [
      zh ? "📊 nanoka 图鉴推送状态" : "📊 nanoka push status",
      `${zh ? "数据版本" : "Data version"}：${state.latest || "-"}（${versionTag(state.latest !== state.live, lang)}）`,
      `${zh ? "正式服版本" : "Live version"}：${state.live || "-"}`,
      `${zh ? "上次检查" : "Last check"}：${lastCheck}`,
      `${zh ? "检查间隔" : "Interval"}：${zh ? "每" : "every "}${cfg.checkInterval} ${zh ? "分钟" : "min"}`,
      `${zh ? "订阅" : "Subscribers"}：${zh ? "群聊" : "groups"} ${cfg.groups.length}｜${zh ? "私聊" : "private"} ${cfg.friends.length}`,
      `${zh ? "待推送" : "Pending"}：${state.queue.length}`,
      `Bot：${isBotReady() ? (zh ? "已连接" : "connected") : (zh ? "未连接" : "disconnected")}`
    ]
    if (state.history.length > 0) {
      lines.push("", zh ? "最近推送：" : "Recent pushes:")
      for (const record of state.history.slice(0, 5)) {
        lines.push(`· ${formatTime(record.at)} ${record.title}${record.ok ? "" : (zh ? "（已放弃）" : " (gave up)")}`)
      }
    }
    await e.reply(lines.join("\n"))
    return true
  }

  /** #图鉴检查更新（主人）：立刻检查一轮，并把结果回给主人 */
  async checkNow() {
    const e = this.e
    // 规则里声明了 permission，正常由加载器拦截；方法内再自防一次
    if (!e.isMaster) {
      await e.reply("暂无权限，只有主人才能操作")
      return true
    }
    if (Date.now() - lastManual < MANUAL_INTERVAL) {
      await e.reply("刚刚才检查过，请稍后再试")
      return true
    }
    lastManual = Date.now()
    await e.reply("正在检查更新…")
    try {
      const result = await runCheck({ force: true, reason: "手动" })
      await e.reply(describeResult(result))
    } catch (error) {
      logger.error(`[nanoka] 手动检查失败: ${error.message}`)
      await e.reply(`检查失败：${error.message}`)
    }
    return true
  }

  /** #图鉴推送测试（主人）：按真实推送的格式，在当前会话发一条「测试服新增内容」 */
  async testPush() {
    const e = this.e
    if (!e.isMaster) {
      await e.reply("暂无权限，只有主人才能操作")
      return true
    }
    const cfg = Config.get()
    const zh = cfg.language !== "en"
    await e.reply(zh ? "正在生成测试推送…" : "Generating a test push…")
    try {
      const { latest, live, newItems } = await buildBetaNew()
      const added = renderNewItems(newItems, cfg.language)

      // 与真实推送一致：附带详情长图（天赋 / 精炼 / 套装效果）
      let detail = null
      let detailText = ""
      try {
        const newDetails = await buildNewDetails(newItems, cfg.language, latest)
        detail = buildDetailModel({
          newDetails,
          changes: null,
          lang: cfg.language,
          title: zh ? `nanoka 测试服新增内容（正式服 ${live}）` : `nanoka Beta New Content (live ${live})`
        })
        if (detail) detailText = renderDetailText({ newDetails, changes: null, lang: cfg.language })
      } catch (error) {
        logger.warn(`[nanoka] 构建测试详情失败：${error.message}`)
      }

      const header = zh
        ? [
            "🧪 nanoka 推送测试",
            `数据版本：${latest}（${versionTag(latest !== live, "zh")}）`,
            added.count > 0 ? "以下是测试服相对正式服的新增内容：" : "当前测试服没有相对正式服的新增内容。"
          ]
        : [
            "🧪 nanoka push test",
            `Data version: ${latest} (${versionTag(latest !== live, "en")})`,
            added.count > 0 ? "New content in beta compared with live:" : "No new beta content compared with live."
          ]
      const message = await buildMessage(
        { text: [...header, ...added.lines].join("\n"), icons: added.icons, detail, detailText },
        { withImage: cfg.notify.withImage }
      )
      await e.reply(message)
    } catch (error) {
      logger.error(`[nanoka] 测试推送失败: ${error.message}`)
      await e.reply(`测试推送失败：${error.message}`)
    }
    return true
  }

  /** #图鉴群列表（主人）：列出 Bot 所在的群及其 ID，方便手动填写订阅 */
  async groupList() {
    const e = this.e
    if (!e.isMaster) {
      await e.reply("暂无权限，只有主人才能操作")
      return true
    }
    let groups = []
    try {
      groups = Bot.getGroupArray()
    } catch (error) {
      logger.debug(`[nanoka] 获取群列表失败: ${error.message}`)
    }
    if (!Array.isArray(groups) || groups.length === 0) {
      await e.reply("暂时拿不到群列表（部分适配器要等群里有人发言后才有缓存）")
      return true
    }
    const lines = ["Bot 所在的群（名称：ID）："]
    for (const group of groups.slice(0, 30)) {
      const subscribed = Config.get().groups.some(id => sameId(id, group.group_id))
      lines.push(`${group.group_name || "(未命名)"}：${group.group_id}${subscribed ? " ✅" : ""}`)
    }
    if (groups.length > 30) lines.push(`…共 ${groups.length} 个群`)
    await e.reply(lines.join("\n"))
    return true
  }
}
