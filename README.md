<div align="center">

# gi-nanoka-plugin 图鉴更新推送

TRSS-Yunzai 插件：检测 [gi.nanoka.cc](https://gi.nanoka.cc) 的新角色 / 新圣遗物 / 新武器 / 测试服新版本（diff 更新），渲染成深色主题详情长图推送到订阅的群聊；版本更新按**旧版本 | 新版本**两栏对比出图

**纯 Node 实现** · 无需 Python / Chrome · 零 npm 依赖

<img src="docs/preview/character.jpg" alt="角色详情图" width="420">&nbsp;<img src="docs/preview/weapon.jpg" alt="武器详情图" width="420">
<img src="docs/preview/artifact.jpg" alt="圣遗物详情图" width="420">&nbsp;<img src="docs/preview/diff-overview.jpg" alt="更新总览：31 项全部列出" width="420">
<img src="docs/preview/changes.jpg" alt="版本对比图（旧版本 | 新版本）" width="620">

</div>

## 安装

在 Yunzai 根目录执行：

```bash
git clone https://gitee.com/sqb_whu/gi-nanoka-plugin.git ./plugins/gi-nanoka-plugin
cd ./plugins/gi-nanoka-plugin
npm install --omit=dev
```

重启 Yunzai 后自动建立图鉴基线，每 2 小时检查一次更新。后续更新：`git pull` 后重启。

在群里让群主 / 管理员发送 `#订阅图鉴更新` 即完成订阅（主人私聊发送则订阅私聊推送）。

## 指令

| 指令 | 说明 |
|------|------|
| `#订阅图鉴更新` / `#取消订阅图鉴更新` | 订阅 / 退订本群推送（主人私聊发送则订阅私聊） |
| `#查看图鉴 <名称>` | 角色图（立绘 / 面板 / 天赋 / 命之座）、武器图（精炼 1~5）、圣遗物图（套装效果） |
| `#查询图鉴 <关键字>` | 模糊搜索全部图鉴，返回最贴近的 3 个结果 |
| `#查看精N <武器名>` | 武器精炼 N（1~5）详情图 |
| `#查看最新更新` | 最近一次数据更新：按「新增角色 / 新增武器 / 新增圣遗物 / 版本调整」分类多条消息，含**旧版本 | 新版本** 两栏对比图 |
| `#测试服新内容` | 测试服相对正式服的新增条目 + 详情图 |
| `#图鉴推送状态` | 数据版本、订阅列表、最近推送记录 |
| `#图鉴检查更新` / `#图鉴推送测试` / `#图鉴群列表` | 主人指令：手动检查 / 试发推送 / 群列表 |
| `#图鉴帮助` | 查看图片版指令帮助「测试服图鉴更新」 |

## 帮助图片

发送 `#图鉴帮助` 查看图片版指令帮助（测试服图鉴更新）：

<img src="docs/preview/help.png" alt="#图鉴帮助 图片帮助" width="560">

推送内容：新角色 / 新圣遗物 / 新武器（每个角色、每把武器各一张详情图）、测试服新版本、正式服新版本，按分类拆成多条消息发送。推送失败自动补发，停机期间错过的更新启动后补查。适配官方 QQ 机器人（QQBot-Plugin），详情图经图床转公网 URL 发送。

### 版本对比图怎么出

一次数据更新的 diff 清单里有多少条目就列多少条目（例如 7.3.50 共 **31 项**），不会截断：

- **总览页**：31 项全部列出（分类 / 图标 / 星级 / 新增或调整 / 改动摘要），条目数与网页一致
- **对比页**：每条有实质改动的条目一张卡，**旧版本 / 新版本** 两栏并排；角色用祈愿立绘做页头大图，技能 / 命之座 / 规则术语等分区之间留出明显间隔；文本逐字对比（旧侧红删除、新侧绿新增），技能等级倍率表按属性名对齐（新增行 / 移除行 / 数值变化）
- 页数按内容自动分页（`diffPageHeight`），默认不设上限；语音 / 故事默认隐藏，只计数
- 同一段描述在 Lv.1~15 重复出现的合并成一条并标注「Lv.1–15 相同」
- 武器精炼 R1~R5 只差数值的改动合并成一条，标注「精炼 1–5」，不再分五段展示

## 配置

推荐直接在群里发送 `#订阅图鉴更新` 订阅，或安装 guoba-plugin 可视化配置。也可编辑 `config/config/push.yaml`：

```yaml
checkInterval: 120      # 检查间隔（分钟），修改后需重启
language: zh            # 推送语言 zh / en
notify:
  withImage: true       # 附带详情图
  versionDiff: true     # 测试服新版本（diff 更新）
splitByCategory: true   # 按分类拆成多条消息：新增角色 / 新增武器 / 新增圣遗物 / 版本调整
diffSkipQuotes: true    # 对比图隐藏语音（改动量最大）
diffSkipStories: true   # 对比图隐藏故事
diffMaxPages: 0         # 对比图最多几页，0 = 不限制
diffPageHeight: 3400    # 每页对比图的高度上限（像素）
maxListed: 50           # 文字摘要里「有调整」每类最多列出多少项
maxRetry: 3             # 推送失败重试轮数
```

## 作者与声明

- **重写版（本项目）**：[sqb_whu](https://gitee.com/sqb_whu)
- **原版插件**：[wisped/gi-nanoka-plugin](https://gitee.com/wisped/gi-nanoka-plugin)（Selenium 截图版，本项目基于其 fork 重写）
- 一切资料来源于 [gi.nanoka.cc](https://gi.nanoka.cc)，数据版权同 nanoka 网站 · [MIT License](LICENSE)
