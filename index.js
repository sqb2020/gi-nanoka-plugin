/* global logger */

import fs from "fs"
import path from "path"
import { fileURLToPath } from "url"
import { startNanokaUpdater } from "./apps/nanoka-cc-updater.js"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// 导出消息响应插件
export * from "./apps/nanoka-query.js"

logger.mark("[nanoka-cc] gi.nanoka.cc 图鉴查询插件已加载")

// 检查各数据目录
const categories = [
  { dir: path.join(__dirname, "data", "diff"), label: "diff" },
  { dir: path.join(__dirname, "data", "character"), label: "角色" },
  { dir: path.join(__dirname, "data", "artifact"), label: "圣遗物" },
  { dir: path.join(__dirname, "data", "weapon"), label: "武器" },
]

for (const cat of categories) {
  if (!fs.existsSync(cat.dir)) {
    logger.warn(`[nanoka-cc] 数据目录不存在: ${cat.dir}`)
    logger.warn(`[nanoka-cc] 请先运行截图脚本填充 ${cat.label} 数据`)
  } else {
    const count = cat.label === "diff"
      ? fs.readdirSync(cat.dir).filter((file) => file.endsWith(".png")).length
      : fs.readdirSync(cat.dir).filter((file) =>
        fs.statSync(path.join(cat.dir, file)).isDirectory()
      ).length
    logger.mark(`[nanoka-cc] ${cat.label}: ${count} 项`)
  }
}

// 启动 2 小时自动更新检查
startNanokaUpdater()