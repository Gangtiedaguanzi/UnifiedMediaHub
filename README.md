<p align="center">
  <img src="src/UnifiedMediaHub.App/Assets/app-icon.svg" width="112" alt="统一媒体管理器图标">
</p>

<h1 align="center">统一媒体管理器</h1>

<p align="center">
  <b>把你在 X、抖音、小红书、Telegram 上收藏和喜欢的图片、视频，整整齐齐存到自己电脑里。</b><br>
  Windows 桌面程序 · 全部在本机运行 · 免费开源
</p>

<p align="center">
  <a href="https://github.com/Gangtiedaguanzi/UnifiedMediaHub/releases/latest"><img src="https://img.shields.io/github/v/release/Gangtiedaguanzi/UnifiedMediaHub?include_prereleases&label=%E6%9C%80%E6%96%B0%E7%89%88&color=8B5CF6" alt="最新版"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011%20(64%20%E4%BD%8D)-2F7BFF" alt="Windows 10 / 11，64 位">
  <a href="LICENSE"><img src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF%E8%AF%81-GPL--3.0-FF4D9D" alt="许可证 GPL-3.0"></a>
</p>

<p align="center">
  <a href="https://github.com/Gangtiedaguanzi/UnifiedMediaHub/releases/latest"><b>⬇ 下载 Windows 免安装版</b></a>
  &nbsp;·&nbsp;<a href="docs/getting-started.md">新手教程</a>
  &nbsp;·&nbsp;<a href="docs/capabilities.md">能力与限制</a>
  &nbsp;·&nbsp;<a href="#english-summary">English</a>
</p>

<p align="center">
  <img src="docs/images/download-page.png" width="900" alt="下载页：粘贴链接后扫描出的清单，带缩略图，勾选后下载">
  <br><sub>示例数据（离线模拟）。下同。</sub>
</p>

## 它能帮你做什么

- **收藏一次搬回家**：我的喜欢、我的收藏、某个收藏夹、某位作者的全部作品、Telegram 整个频道或群，一次全部列出来。
- **先看清单，再决定下载**：每条都有缩略图、标题、作者和日期，勾选想要的再下载。
- **粘贴就能认**：作品链接，或者从 App 里复制出来的整段分享文案，输入框下面立刻告诉你认出了什么。
- **不重复、能续上**：下过的文件校验后直接复用；中途暂停或断网，再点一次“下载所选”只补缺的。
- **文件井井有条**：每次下载放进一个文件夹，文件名以发布时间开头，按名称排序就是按时间排序。
- **账号只在你手里**：登录在程序打开的专用窗口里由你本人完成，数据只存在本机；遇到验证码、限流会停下来交给你。

## 支持的平台

| 平台 | 单条 | 作者作品 | 我的喜欢 | 收藏 / 收藏夹 | 说明 |
|---|---|---|---|---|---|
| X | ✅ | ✅（未实测） | ✅ | ✅（书签） | 不支持书签文件夹 |
| 小红书 | ✅ | ✅ | ✅ | ✅ | 单个收藏夹每次读前 50 条 |
| 抖音 | ✅ | ✅ | ✅ | ✅ | 列表通过 Edge 里的一个小脚本发送（见下文） |
| Telegram | ✅ 消息链接 | — | — | — | 频道、群、话题整段下载；聊天列表最多读 5000 个 |

各平台哪些已经实测、哪些还没有，见 [能力与限制](docs/capabilities.md)。

## 三种添加内容的方式

下载页顶部有三个入口，选一个就行。扫描只列出清单，不会自动下载。

**① 粘贴链接**：作品、作者主页、Telegram 频道或消息的链接都可以，整段分享文案也能直接粘贴。

<img src="docs/images/add-paste.png" width="900" alt="粘贴链接入口">

**② 收藏和喜欢**：选平台和内容，点“开始扫描”。小红书还可以先读出专辑列表，只扫描其中一个。

<img src="docs/images/add-favorites.png" width="900" alt="收藏和喜欢入口，正在选择小红书专辑">

**③ Telegram 聊天**：读出你的频道、群和私聊（含已归档），搜索后选一个扫描；扫完可以直接换下一个。

<img src="docs/images/add-telegram.png" width="900" alt="Telegram 聊天入口">

## 抖音：从你自己的 Edge 发过来

抖音会拦截程序自带的浏览器，所以抖音的**喜欢、收藏、收藏夹、作者作品**由你在自己的 Edge 里发送：在 Edge 打开列表 → 点页面右下角的“发送到统一媒体管理器” → “读取当前页” → “发送” → 回到程序勾选下载。

- 脚本只发送页面上已经显示的作品，不读取 Cookie、不调用抖音接口、不自动发送。
- 程序只在本机（127.0.0.1）接收，并且要配对令牌；Edge 里登录的账号和程序里的不一致时，会先让你确认。
- 一次性配置约 5 分钟，步骤见 [新手教程 · 抖音 Edge 桥接](docs/getting-started.md#4-抖音-edge-桥接)。只用 X、小红书、Telegram 的话可以跳过。

<img src="docs/images/douyin-bridge.png" width="900" alt="从 Edge 发来的抖音喜欢列表，账号不一致时要求确认">

## 四个页面

<table>
  <tr>
    <td width="50%" valign="top"><b>下载</b>：添加来源、看清单、勾选下载。<br><img src="docs/images/download-page.png" alt="下载页"></td>
    <td width="50%" valign="top"><b>账号</b>：X、小红书在专用窗口里登录；Telegram 扫码或手机号登录。<br><img src="docs/images/page-accounts.png" alt="账号页：Telegram 扫码登录，图中二维码为示例图案"></td>
  </tr>
  <tr>
    <td width="50%" valign="top"><b>历史</b>：打开以前的清单、重新扫描、停止任务。<br><img src="docs/images/page-history.png" alt="历史页"></td>
    <td width="50%" valign="top"><b>设置</b>：下载位置、分类、扫描上限、抖音 Edge 桥接、导出诊断报告。<br><img src="docs/images/page-settings.png" alt="设置页"></td>
  </tr>
</table>

## 下载后的文件

默认保存在你的“下载”文件夹里的 `统一媒体下载`，可以在“设置”里换位置。

```text
统一媒体下载\
└─ x\
   └─ 我的喜欢_账号名_2026-11-19_2005\     ← 每次下载一个文件夹
      ├─ 2026-11-18_213005_作者_标题_作品ID_01.jpg  ← 发布时间开头，按名称排序就是按时间排序
      ├─ 2026-11-18_213005_作者_标题_作品ID_02.jpg
      └─ 2026-11-17_090012_作者_标题_作品ID_01.mp4
```

同一个文件出现在不同任务里时不会重复下载；在不同分类里时优先用硬链接，不重复占空间。

## 安全与隐私

- **登录由你本人完成**：程序打开一个和日常浏览器分开的专用窗口，你在里面自己登录；扫码、密码、验证码都由你自己输入，程序不会替你登录。
- **数据只在本机**：账号、登录状态、Cookie、配对令牌和下载历史只保存在程序文件夹的 `data\private` 里，只有当前 Windows 用户能访问。
- **不往外发任何东西**：只连接你用到的平台和本机地址；没有统计、遥测、自动更新，也不会发给作者或第三方。
- **总开关**：每次启动都是关闭的，不打开就不访问任何平台；关闭会停止程序启动的所有浏览器和下载进程。
- **不乱试**：遇到验证码、限流、登录失效会停下来交给你，不会自动反复重试。
- **干净卸载**：没有开机自启、托盘常驻、系统服务或计划任务，删除文件夹就卸载干净。
- **可以核对**：源码全部公开；从源码安装时，脚本下载的每个组件都先核对 SHA-256，不符就停止。

## 下载安装

### 免安装版（推荐）

1. 到 [Releases](https://github.com/Gangtiedaguanzi/UnifiedMediaHub/releases/latest) 下载 `UnifiedMediaHub-<版本号>-win-x64.zip`（约 330 MB）。
2. 解压到你自己的文件夹（例如“文档”或 D 盘），不要放进 `C:\Program Files`。
3. 双击 **「双击启动.cmd」**。第一次打开如果 Windows 提示“已保护你的电脑”，点“更多信息 → 仍要运行”（程序没有数字签名）。
4. 打开右上角的总开关，按 [新手教程](docs/getting-started.md) 试下载第一条。

### 从源码安装

```powershell
git clone https://github.com/Gangtiedaguanzi/UnifiedMediaHub.git
cd UnifiedMediaHub
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup.ps1
```

装好后从安装目录的 `统一媒体管理器.lnk` 打开。参数、下载了哪些组件、更新和卸载见 [安装](docs/install.md)。

### 让 AI 助手代为安装

能在你电脑上执行命令的 AI 助手（Claude Code、ChatGPT 等）可以代为安装，以后出了问题也能让它按仓库里的说明排查。提示词见 [安装 → 让 AI 助手代为安装](docs/install.md#让-ai-助手代为安装)。登录、扫码和输入密码始终由你自己来做。

## 常见问题

<details>
<summary><b>要钱吗？</b></summary>

不要。程序免费，源码以 GPL-3.0 开源。
</details>

<details>
<summary><b>支持 Mac、Linux 或手机吗？</b></summary>

不支持。只支持 Windows 10（1803 或更新）/ 11，64 位；界面只有中文。
</details>

<details>
<summary><b>一定要登录吗？</b></summary>

公开的单条作品通常不用。读取你自己的收藏、喜欢、Telegram 聊天，需要先在“账号”页登录你自己的账号。
</details>

<details>
<summary><b>会不会影响我的账号？</b></summary>

不能保证不会。部分平台不允许自动化访问或批量下载。程序不绕过验证码，遇到限流会停下，但用不用、用多频繁由你自己判断。建议先少量试用，不要短时间内反复扫描很长的列表。
</details>

<details>
<summary><b>下载到一半断了怎么办？</b></summary>

再点一次“下载所选”。已完成的文件按大小和 SHA-256 校验后复用，只补缺的；未完成的单个文件会从头下载。
</details>

<details>
<summary><b>为什么抖音要用 Edge？</b></summary>

抖音会拦截程序自带的浏览器，所以列表改由你自己的 Edge 发送。单条抖音作品仍然可以直接粘贴链接下载。
</details>

<details>
<summary><b>Windows 或杀毒软件拦截怎么办？</b></summary>

程序没有数字签名，所以第一次打开会有“已保护你的电脑”提示，点“更多信息 → 仍要运行”。随附的 gallery-dl 和 tdl 是开源下载工具，偶尔会被误报；是否放行由你决定。
</details>

<details>
<summary><b>怎么升级、卸载？</b></summary>

升级：解压新版本，关闭程序，把旧文件夹里的 `data` 复制到新文件夹，再用新文件夹的「双击启动.cmd」打开。卸载：关闭程序后删除整个文件夹。下载的媒体文件在你设置的位置，不会被删除。
</details>

<details>
<summary><b>遇到问题怎么反馈？</b></summary>

到 [Issues](https://github.com/Gangtiedaguanzi/UnifiedMediaHub/issues) 提问，只附“设置 → 维护 → 导出诊断报告”生成的报告。报告已经脱敏，不含账号、链接或本机路径。**不要**贴账号名、带个人信息的截图，也不要上传 `data` 文件夹。
</details>

## 文档

| 文档 | 内容 |
|---|---|
| [docs/getting-started.md](docs/getting-started.md) | 新手教程，包括抖音 Edge 桥接配置 |
| [docs/usage.md](docs/usage.md) | 各功能说明 |
| [docs/capabilities.md](docs/capabilities.md) | 能力与限制 |
| [docs/install.md](docs/install.md) | 安装、更新、卸载、下载了哪些组件 |
| [docs/protocol.md](docs/protocol.md) | Core 与 worker 之间的协议（开发用） |
| [AGENTS.md](AGENTS.md) | 给 AI 代理的安装与开发规则 |

## 开发

### 目录结构

| 路径 | 内容 |
|---|---|
| `src/UnifiedMediaHub.App` | WPF 界面 |
| `src/UnifiedMediaHub.Core` | 任务、数据库、来源识别、worker 进程管理 |
| `tests/UnifiedMediaHub.Tests` | xUnit 测试（Core 与 WPF 界面） |
| `worker/src`、`worker/test` | Node worker（各平台适配、下载、浏览器控制）及其测试 |
| `engines/tdl` | 对上游 tdl v0.20.4 的修改（overlay + patch），AGPL-3.0 |
| `bridge/` | 抖音 Edge 桥接用户脚本，GPL-3.0-only |
| `scripts/` | 安装、构建、打包、启用、校验脚本 |

### 准备与构建

```powershell
# 只准备运行组件（.tooling、runtime、node_modules），不构建不安装
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup.ps1 -PrepareOnly

# 每个新的 PowerShell 窗口先设置项目内缓存
$env:DOTNET_CLI_HOME = "$PWD\.cache\dotnet-home"
$env:NUGET_PACKAGES  = "$PWD\.cache\nuget"
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'

# 自包含发布到 artifacts\current-app
.\scripts\build.ps1

# 组装一个版本到 <安装目录>\releases\<版本号>（不覆盖已有版本），并切换快捷方式
.\scripts\package.ps1 -Version <版本号> -InstallRoot <安装目录> -Activate
```

修改版 tdl 可以用 `scripts\build-tdl.ps1`（PowerShell 7 + Go）从源码重新构建。

### 测试

先跑 Core 与界面测试。它会顺带构建 worker 测试要启动的辅助程序 `tests\fixtures\CrashHarness`：

```powershell
.tooling\dotnet\dotnet.exe test tests\UnifiedMediaHub.Tests
```

通过标准是失败数为 0。

再跑 worker 测试。必须预加载断网保护，在仓库根目录运行：

```powershell
runtime\node\node.exe --import ./worker/test/fixtures/offline-network.mjs --test --test-concurrency=2 worker/test/*.test.mjs
```

通过标准是输出末尾 `# fail 0`。所有测试都是离线的合成数据，不访问真实平台、不读取任何账号。界面截图来自离线冒烟测试 `UnifiedMediaHub.exe --smoke-test <空文件夹>`，同样只用示例数据。

## 使用者责任与平台条款

- 本程序只用于下载**你自己有权访问、并有权保存**的内容，例如你自己的收藏和喜欢。下载、保存或再分发他人作品，可能需要作者授权。
- 使用前请阅读并遵守各平台的用户协议与开发者条款（X、抖音、小红书、Telegram）。部分平台不允许自动化访问或批量下载；是否使用、如何使用，由使用者自行判断并承担责任。
- 程序不绕过验证码、不破解加密、不共享账号；遇到平台限制会停下来交给你。
- 平台网页经常变化，功能可能随时失效。
- 本项目与上述平台没有任何关联，也没有得到它们的认可。

## 许可证

本项目以 **GPL-3.0-only** 发布，全文见 [LICENSE](LICENSE)。例外：

- `engines/tdl/`：对上游 tdl 的修改，按上游要求使用 AGPL-3.0（见 `engines/tdl/LICENSE`）。
- `bridge/`：GPL-3.0-only（见 `bridge/COPYING`），与项目一致。

随附第三方组件及其许可证见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

## English summary

UnifiedMediaHub is a Windows desktop app that downloads media from *your own* lists on X, Douyin, Xiaohongshu and Telegram: likes, saved items, folders, an author's posts, and chats you can already see. You sign in yourself in a separate app-owned browser window; everything runs locally and nothing is sent to the author or any third party. Scans list items first, you tick what you want, and finished files are verified and never downloaded twice. Douyin lists are sent from your own Edge through a small paired userscript.

[Download the portable build](https://github.com/Gangtiedaguanzi/UnifiedMediaHub/releases/latest), unzip it, and run `双击启动.cmd`. The UI is Chinese only; Windows 10 (1803+) / 11, 64-bit. License: GPL-3.0-only, except `engines/tdl/` (AGPL-3.0, modified upstream tdl).
