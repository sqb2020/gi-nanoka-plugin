# gi-nanoka-cc 图鉴查询插件

基于 [Yunzai-Bot](https://github.com/Le-niao/Yunzai-Bot) 框架的 QQ 机器人插件，支持查询 [gi.nanoka.cc](https://gi.nanoka.cc) 网站上的角色、圣遗物、武器图鉴与版本更新记录。

## 功能

### 图鉴查询
- **#查看图鉴 \<名称\>** — 查询角色 / 圣遗物 / 武器（精1）截图
  - 依次匹配：角色 → 圣遗物 → 武器，返回最先命中的结果
- **#查询图鉴 \<关键字\>** — 模糊搜索全部图鉴，返回最贴近的 3 个结果
  - 支持部分匹配、错字容忍等常见模糊查询法，例如 `#查询图鉴 翠绿`
  - 拿到结果后可用 `#查看图鉴 <名称>` 查看对应截图
- **#查看精N \<武器名\>** — 查询指定精炼等级的武器截图（N=1~5）

### 版本更新
- **#查看最新更新** — 发送最新版本更新的 diff 截图

### 自动更新
- 每 2 小时自动检查页面上是否有新角色 / 新圣遗物 / 新武器 / 新版本
- 检测到新版本（diff 更新）时自动调用截图脚本补充变更项，并发送更新通知
  （含角色 / 武器 / 圣遗物的变更名单与查看指引）
- 截图脚本 / 分类检查脚本发现并补充缺失截图时仅在后台记录日志，不再发送通知

## 安装

### 1. 安装到 Yunzai-Bot 插件目录

```bash
cd Yunzai-Bot/plugins
cp -r /path/to/gi-nanoka-cc .
```

### 2. 安装 Python 依赖

```bash
cd gi-nanoka-cc/bin
pip install selenium
```

### 3. 安装 Chrome 浏览器

确保系统中安装了 Chrome 浏览器（用于 Selenium 截图）。

- 从 https://www.google.com/chrome/ 下载安装

### 4. 配置 ChromeDriver（可选，推荐）

将下载的 `chromedriver.exe` 放到 `bin/node_modules/` 目录下，程序会自动优先使用：

```bash
mkdir gi-nanoka-cc/bin/node_modules
# 将 chromedriver.exe 放入该目录
```

如果不提供 chromedriver，Selenium Manager 会自动下载匹配版本。

## 配置

配置文件位于 `bin/config.json`：

```json
{
  "chrome": {
    "path": "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
  },
  "screenshot": {
    "language": "zh",
    "device_scale_factor": 2
  },
  "python": {
    "path": "python"
  },
  "admin": {
    "qq": 10001
  },
  "notify": {
    "friends": [10002, 10003],
    "groups": [100000001, 100000002]
  }
}
```

| 字段 | 说明 |
|------|------|
| `chrome.path` | Chrome 浏览器可执行文件路径，留空则使用系统默认 |
| `screenshot.language` | 截图语言：`zh`（中文）或 `en`（英文） |
| `screenshot.device_scale_factor` | 截图 DPR（2 为高清，1 为标准） |
| `python.path` | Python 解释器路径，默认 `python` |
| `admin.qq` | 管理员 QQ，更新通知会私聊该账号（向后兼容字段） |
| `notify.friends` | 额外接收更新通知私聊的 QQ 号数组（除 `admin.qq` 之外） |
| `notify.groups` | 接收更新通知的群聊号数组 |

> 更新通知会同时发送给：`admin.qq` + `notify.friends` 中的全部私聊，以及 `notify.groups` 中的全部群聊。`notify.friends` / `notify.groups` 留空数组 `[]` 表示不额外推送。

## 使用

### 全量截图

```bash
cd gi-nanoka-cc/bin

# 角色截图
python screenshot_character.py

# 圣遗物截图
python screenshot_artifact.py

# 武器截图（含精炼 1~5）
python screenshot_weapon.py

# 版本更新对比图
python screenshot_diff.py
```

### 启动机器人插件

在 Yunzai-Bot 中使用：

```
#查看图鉴 七七
#查询图鉴 翠绿
#查看精5 和璞鸢
#查看最新更新
```

## 目录结构

```
Yunzai-Bot/plugins/gi-nanoka-cc/
├── index.js                    # 插件入口
├── README.md
├── apps/
│   ├── nanoka-query.js         # 消息处理（图鉴查询 + 更新查询）
│   └── nanoka-cc-updater.js    # 自动更新检查器（2h 定时）
├── bin/
│   ├── config.json             # 外部配置文件
│   ├── selenium_helper.py      # Selenium 辅助模块
│   ├── screenshot_weapon.py    # 武器截图脚本
│   ├── screenshot_character.py # 角色截图脚本
│   ├── screenshot_artifact.py  # 圣遗物截图脚本
│   └── screenshot_diff.py      # 版本更新 diff 截图脚本
└── data/
    ├── diff/                   # 版本更新截图
    ├── character/              # 角色图鉴
    ├── artifact/               # 圣遗物图鉴
    ├── weapon/                 # 武器图鉴（含精炼等级）
    └── no-slider.json          # 无精炼滑块的武器列表
```

## 注意事项

- 首次运行截图脚本时需要等待浏览器加载，耗时较长
- 武器截图需要页面包含精炼滑块，脚本会自动处理滑块交互
- 网络环境较差时截图脚本会超时，可适当增加超时时间
- 截图存放于 `data/` 目录，机器人直接读取本地图片发送

## 一切资料来源于gi.nanoka.cc，数据版权声明：同nanoka网站
