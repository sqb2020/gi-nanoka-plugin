import fs from "fs"
import path from "path"
import { fileURLToPath } from "url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CONFIG_PATH = path.join(__dirname, "bin", "config.json")

// ============================================================
// 配置读写（直接操作 bin/config.json，和 updater 同一份配置）
// ============================================================

function _readConfig() {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, "utf-8")
    return JSON.parse(raw)
  } catch {
    return {}
  }
}

function _writeConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), "utf-8")
}

/** 将 dot-path 写入嵌套对象（如 "screenshot.language" → obj.screenshot.language） */
function _deepSet(obj, dotPath, value) {
  const keys = dotPath.split(".")
  let cur = obj
  for (let i = 0; i < keys.length - 1; i++) {
    if (!cur[keys[i]] || typeof cur[keys[i]] !== "object") {
      cur[keys[i]] = {}
    }
    cur = cur[keys[i]]
  }
  cur[keys[keys.length - 1]] = value
}

// ============================================================
// Guoba 入口
// ============================================================

export function supportGuoba() {
  return {
    pluginInfo: {
      name: "gi-nanoka-cc",
      title: "gi.nanoka.cc 图鉴查询",
      isV3: true,
      isV2: false,
      description:
        "基于 gi.nanoka.cc 网站的角色 / 圣遗物 / 武器图鉴截图查询插件，" +
        "支持精炼等级查询、版本更新记录查看，每 2 小时自动检查并增量更新截图。",
      icon: "game-icons:ancient-sword",
      iconColor: "#b892ff",
    },
    configInfo: {
      schemas: [
        // ---- Chrome ----
        {
          label: "Chrome 浏览器",
          component: "SOFT_GROUP_BEGIN",
        },
        {
          field: "chrome.path",
          label: "Chrome 可执行文件路径",
          bottomHelpMessage: "留空则使用系统默认 Chrome",
          component: "Input",
          componentProps: {
            placeholder: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          },
        },

        // ---- 截图 ----
        {
          label: "截图设置",
          component: "SOFT_GROUP_BEGIN",
        },
        {
          field: "screenshot.language",
          label: "截图语言",
          bottomHelpMessage: "zh（中文）或 en（英文）",
          component: "Input",
          componentProps: {
            placeholder: "zh",
          },
        },
        {
          field: "screenshot.device_scale_factor",
          label: "截图 DPR",
          bottomHelpMessage: "2 = 高清，1 = 标准",
          component: "InputNumber",
          componentProps: {
            min: 1,
            max: 4,
            step: 1,
            placeholder: "2",
          },
        },

        // ---- Python ----
        {
          label: "Python 环境",
          component: "SOFT_GROUP_BEGIN",
        },
        {
          field: "python.path",
          label: "Python 解释器路径",
          bottomHelpMessage: "默认 python，也可填完整路径",
          component: "Input",
          componentProps: {
            placeholder: "python",
          },
        },

        // ---- 推送通知 ----
        {
          label: "更新通知推送",
          component: "SOFT_GROUP_BEGIN",
        },
        {
          field: "admin.qq",
          label: "管理员 QQ",
          bottomHelpMessage: "更新通知始终私聊该账号",
          component: "InputNumber",
          componentProps: {
            placeholder: "3138739755",
          },
        },
        {
          field: "notify.friends",
          label: "额外私聊 QQ",
          bottomHelpMessage: "除管理员外额外接收私聊通知的 QQ 号",
          component: "GTags",
          componentProps: {
            allowAdd: true,
            allowDel: true,
            valueFormatter: ((v) => Number.parseInt(v)).toString(),
          },
        },
        {
          field: "notify.groups",
          label: "群聊推送群号",
          bottomHelpMessage: "接收更新通知的群聊号",
          component: "GTags",
          componentProps: {
            allowAdd: true,
            allowDel: true,
            valueFormatter: ((v) => Number.parseInt(v)).toString(),
          },
        },
      ],

      getConfigData() {
        return _readConfig()
      },

      setConfigData(data, { Result }) {
        try {
          const cfg = _readConfig()
          for (const key of Object.keys(data)) {
            _deepSet(cfg, key, data[key])
          }
          _writeConfig(cfg)
          return Result.ok({}, "配置已保存~")
        } catch (e) {
          return Result.error({}, `保存失败: ${e.message}`)
        }
      },
    },
  }
}