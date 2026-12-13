/**
 * 锅巴面板（guoba-plugin / guoba-plugin-next）配置界面
 *
 * 面板保存时传来的字段名可以带点号（如 notify.merge），
 * Config.set 会展开成嵌套结构后再写进 config/config/push.yaml。
 */
import Config, { INTERVALS, PERMISSIONS } from "./components/Config.js"

const intervalOptions = minutes => ({
  label: minutes < 60 ? `每 ${minutes} 分钟` : `每 ${minutes / 60} 小时`,
  value: minutes
})

const switchField = (key, label, bottomHelpMessage) => ({
  field: key,
  label,
  bottomHelpMessage,
  component: "Switch"
})

export function supportGuoba() {
  return {
    pluginInfo: {
      name: "gi-nanoka-plugin",
      title: "nanoka 图鉴更新推送",
      isV3: true,
      isV2: false,
      version: "5.2.0",
      author: "sqb_whu",
      authorLink: "https://gitee.com/sqb_whu",
      link: "https://gitee.com/sqb_whu/gi-nanoka-plugin",
      description: "检测 gi.nanoka.cc 的新角色 / 新圣遗物 / 新武器 / 测试服新版本（diff 更新）并推送到群。" +
        "纯 Node 实现，直接读取 CDN 数据，无需 Python 与 Chrome；推送附带深色主题详情长图。",
      icon: "game-icons:ancient-sword",
      iconColor: "#b892ff"
    },
    configInfo: {
      schemas: [
        // ---- 推送设置 ----
        { label: "推送设置", component: "SOFT_GROUP_BEGIN" },
        {
          field: "groups",
          label: "推送群聊",
          bottomHelpMessage: "也可以直接在群里发送 #订阅图鉴更新",
          component: "GSelectGroup",
          componentProps: { placeholder: "选择要接收推送的群" }
        },
        {
          field: "friends",
          label: "私聊推送",
          bottomHelpMessage: "留空则不私聊；主人私聊发送 #订阅图鉴更新 也会加入",
          component: "GSelectFriend",
          componentProps: { placeholder: "选择要接收推送的好友" }
        },
        switchField("notify.newCharacter", "新角色", "图鉴里出现新角色时推送"),
        switchField("notify.newWeapon", "新武器", "图鉴里出现新武器时推送"),
        switchField("notify.newArtifact", "新圣遗物", "图鉴里出现新圣遗物时推送"),
        switchField("notify.versionDiff", "测试服新版本", "数据版本号变化（diff 更新）时推送变更摘要"),
        switchField("notify.liveVersion", "正式服新版本", "正式服版本号变化时推送"),
        switchField("notify.withImage", "附带图标", "新增条目附带官网图标（取不到时自动只发文字）"),
        switchField(
          "notify.merge",
          "合并为一条消息",
          "同一轮检查发现的多类更新合并成一条。官方 QQ 机器人（QQBot）的主动消息约每群每月 4 条，建议保持开启"
        ),

        // ---- 检查设置 ----
        { label: "检查设置", component: "SOFT_GROUP_BEGIN" },
        {
          field: "checkInterval",
          label: "检查间隔",
          bottomHelpMessage: "修改后需重启 Yunzai 生效",
          component: "Select",
          componentProps: { options: INTERVALS.map(intervalOptions) }
        },
        {
          field: "language",
          label: "推送语言",
          component: "Select",
          componentProps: {
            options: [
              { label: "中文", value: "zh" },
              { label: "English", value: "en" }
            ]
          }
        },
        {
          field: "subscribePermission",
          label: "群内订阅权限",
          bottomHelpMessage: "谁可以在群里发送 #订阅图鉴更新",
          component: "Select",
          componentProps: {
            options: [
              { label: "仅主人", value: "master" },
              { label: "群主", value: "owner" },
              { label: "群主或管理员", value: "admin" },
              { label: "所有人", value: "all" }
            ].filter(option => PERMISSIONS.includes(option.value))
          }
        },
        switchField("startupCheck", "启动时补查", "Yunzai 启动后补查一次，把停机期间错过的更新补上"),

        // ---- 过滤与重试 ----
        { label: "过滤与重试", component: "SOFT_GROUP_BEGIN" },
        switchField(
          "notifyCharacterVariants",
          "角色的其他形态也算新角色",
          "旅行者的各元素形态、奇偶等（ID 形如 10000005-2）默认不单独推送"
        ),
        switchField("notifyBeyondWeapon", "真化 / 超越武器也算新武器", "ID 以 3 开头的武器默认不单独推送"),
        switchField("splitByCategory", "分类多条消息", "新增角色 / 新增武器 / 新增圣遗物 / 版本调整 各自一条消息发送"),
        switchField("diffSkipQuotes", "对比图隐藏语音", "语音台词改动量大，默认只在条目清单里计数"),
        switchField("diffSkipStories", "对比图隐藏故事", "角色故事文本改动量大，默认隐藏"),
        {
          field: "diffMaxPages",
          label: "对比图最多页数",
          bottomHelpMessage: "0 表示不限制，按内容自动分页（每页高度由 diffPageHeight 控制）",
          component: "InputNumber",
          componentProps: { min: 0, max: 40, step: 1 }
        },
        {
          field: "maxListed",
          label: "「有调整」每类最多列出",
          bottomHelpMessage: "文字摘要里的条目上限，超出部分折叠成「另有 N 项」",
          component: "InputNumber",
          componentProps: { min: 3, max: 50, step: 1 }
        },
        {
          field: "maxRetry",
          label: "推送失败重试次数",
          bottomHelpMessage: "某个群 / 个人推送失败后，最多再尝试几轮；0 表示失败即放弃",
          component: "InputNumber",
          componentProps: { min: 0, max: 10, step: 1 }
        },
        {
          field: "sendDelay",
          label: "推送间隔（毫秒）",
          bottomHelpMessage: "连续向多个群推送时的间隔，避免触发风控",
          component: "InputNumber",
          componentProps: { min: 0, max: 60000, step: 100 }
        }
      ],

      getConfigData() {
        return Config.get()
      },

      setConfigData(data, { Result }) {
        try {
          const patch = {}
          for (const [key, value] of Object.entries(data || {})) {
            if (value !== undefined) patch[key] = value
          }
          Config.set(patch)
          return Result.ok({}, "配置已保存~ 检查间隔需重启 Yunzai 后生效")
        } catch (error) {
          return Result.error({}, `保存失败: ${error.message}`)
        }
      }
    }
  }
}
