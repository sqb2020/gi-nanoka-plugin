<div align="center">

# gi-nanoka-plugin 图鉴更新推送

TRSS-Yunzai 插件：检测 [gi.nanoka.cc](https://gi.nanoka.cc) 的新角色 / 新圣遗物 / 新武器 / 测试服新版本（diff 更新），渲染成深色主题详情长图推送到订阅的群聊与私聊

**纯 Node 实现** · 直接读取 nanoka 公开 CDN · 无需 Python / Chrome · 零 npm 依赖

<img src="docs/preview/character.jpg" alt="角色详情图" width="420">&nbsp;<img src="docs/preview/weapon.jpg" alt="武器详情图" width="420">
<img src="docs/preview/artifact.jpg" alt="圣遗物详情图" width="420">&nbsp;<img src="docs/preview/changes.jpg" alt="版本改动明细图" width="420">

</div>

## 安装部署

在 **Yunzai 根目录**执行（TRSS-Yunzai / Miao-Yunzai 均适用）：

```bash
git clone https://gitee.com/sqb_whu/gi-nanoka-plugin.git ./plugins/gi-nanoka-plugin
cd ./plugins/gi-nanoka-plugin
npm install --omit=dev
```

然后重启 Yunzai（`#重启` 或进程重启）。插件加载后自动建立图鉴基线，之后每 2 小时自动检查一次。

> 插件零 npm 依赖，`npm install` 仅按标准流程执行、瞬时完成。
> 无需安装 Python、Chrome、Selenium，也不需要跑任何截图脚本。

### 更新

```bash
cd ./plugins/gi-nanoka-plugin
git pull
```

更新后重启 Yunzai 生效。

### 快速开始

在要接收推送的群里，让群主 / 管理员发送：

```
#订阅图鉴更新
```

完成。主人私聊发送同指令可订阅私聊推送；发 `#图鉴推送状态` 查看运行状态。

## 功能

### 更新推送（定时，默认每 2 小时）

| 事件 | 说明 |
|------|------|
| 新角色 / 新圣遗物 / 新武器 | 图鉴清单出现新条目：文字摘要 + **多张详情图**——每个角色一张（立绘、名片、头像、90 级面板、天赋 / 固有天赋 / 命之座、养成材料），每把武器一张（图标 + 精炼 1~5 全部效果），圣遗物合一张（套装效果 + 部件） |
| 测试服新版本（diff 更新） | 数据版本号变化（如 `7.2.53 → 7.2.54`）时：文字摘要 + 改动明细图，列出**具体改动了什么**（改前 → 改后，保留游戏关键词色，自动过滤图片名等无意义改动） |
| 正式服新版本 | `gi.live` 版本号变化时提示 |

- 推送前校验 CDN 数据完整性（条目骤减视为站点发布中，本轮作废），避免误报。
- 详情图与摘要**拆条发送**，断点记录在本地状态，发送失败自动补发。
- Yunzai 停机期间错过的更新，启动后自动补查补上。

### 图鉴查询

| 指令 | 说明 |
|------|------|
| `#查看图鉴 <名称>` | 渲染详情图：角色（立绘 / 面板 / 天赋 / 命之座）、武器（精炼 1~5）、圣遗物（套装效果） |
| `#查询图鉴 <关键字>` | 模糊搜索全部图鉴，返回最贴近的 3 个结果（支持错字容忍） |
| `#查看精N <武器名>` | 渲染武器详情图（精炼 1~5 全部效果） |
| `#查看最新更新` | 最近一次测试服数据更新：摘要 + 改动明细图 |
| `#测试服新内容` | 测试服相对正式服的新增条目 + 多张详情图 |

### 订阅与状态

| 指令 | 权限 | 说明 |
|------|------|------|
| `#订阅图鉴更新` | 群主 / 管理员（可配） | 在群里发送订阅本群；主人私聊发送订阅私聊 |
| `#取消订阅图鉴更新` | 同上 | 取消订阅 |
| `#图鉴推送状态` | 所有人 | 数据版本、上次检查、订阅列表、待推送队列、最近推送记录 |
| `#图鉴检查更新` | 主人 | 立刻检查一轮并回报结果 |
| `#图鉴推送测试` | 主人 | 按真实推送格式试发一条 |
| `#图鉴群列表` | 主人 | 列出 Bot 所在的群及 ID |

## 配置

推荐两种方式，改完即时生效（检查间隔需重启）：

1. **指令订阅**：直接在目标群发 `#订阅图鉴更新`（最省事）；
2. **锅巴面板**：安装 guoba-plugin 后可视化配置（群选择、推送开关、检查间隔、过滤与重试等）。

也可以手动编辑 `config/config/push.yaml`（首次自动从默认配置生成），主要项：

```yaml
checkInterval: 120      # 检查间隔（分钟），可选 5/10/12/15/20/30/60/120/.../1440
language: zh            # 推送语言 zh / en
groups: []              # 推送群聊（订阅指令自动写入）
notify:
  versionDiff: true     # 测试服新版本（diff 更新）
  liveVersion: true     # 正式服新版本
  withImage: true       # 附带详情图（关闭则只发文字）
maxRetry: 3             # 推送失败重试轮数
```

## 官方 QQ 机器人（QQBot）说明

适配 [QQBot-Plugin](https://gitee.com/wind-trace-typ/Yunzai-QQBot-Plugin)（官方机器人接口）：

- 详情图通过图床 / 本地文件服务器转为公网可访问的 URL 发送，需配合 ImageBed-Plugin 或有公网访问能力的文件服务器；
- 发送间隔、重试次数均可在配置中调整。

## 目录结构

```
gi-nanoka-plugin/
├── index.js                     # 插件入口
├── guoba.support.js             # 锅巴面板
├── package.json
├── apps/
│   ├── nanoka-updater.js        # 订阅管理 + 定时检查 + 状态指令
│   └── nanoka-query.js          # 图鉴查询指令
├── components/                  # CDN 客户端 / 检测 / 推送 / 详情构建 / 渲染数据
├── resources/detail/            # 四个渲染模板（角色 / 武器 / 圣遗物 / 改动明细）
├── docs/preview/                # README 预览图
└── config/default_config/push.yaml
```

运行时数据：`data/state.json`（图鉴基线与推送队列，可删除重建）。

## 作者

- **重写版（本项目）**：[sqb_whu](https://gitee.com/sqb_whu) —— TRSS-Yunzai 纯 Node 版（CDN 直读、详情长图、多图拆条、深色 UI、字体注入、立绘 / 名片 / 养成材料展示）
- **原版插件**：[wisped/gi-nanoka-plugin](https://gitee.com/wisped/gi-nanoka-plugin) —— Selenium + Chrome 截图版（本项目基于其 fork 重写而来）

## 数据来源与声明

一切资料来源于 [gi.nanoka.cc](https://gi.nanoka.cc)，数据版权声明同 nanoka 网站。本插件仅做数据的定时抓取、格式化渲染与推送，请在 nanoka 网站允许的范围内使用。

## 许可证

[MIT](LICENSE)
