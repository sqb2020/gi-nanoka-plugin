/* global logger */

/**
 * gi.nanoka.cc 图鉴更新推送 / 查询
 *
 * 纯 Node 实现，直接读取 nanoka 的 CDN JSON，不需要 Python、Chrome，也没有额外依赖。
 * 定时检查与订阅指令在 apps/nanoka-updater.js，图鉴查询在 apps/nanoka-query.js。
 */
export * from "./apps/nanoka-query.js"
export * from "./apps/nanoka-help.js"
export * from "./apps/nanoka-updater.js"

logger.mark("[nanoka] gi.nanoka.cc 图鉴更新推送插件已加载（无需 Python / Chrome）")
