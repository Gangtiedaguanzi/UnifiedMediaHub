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
  <img src="docs/images/download-page.png" width="900" alt="小红书收藏清单，包含缩略图、媒体类型与保存状态">
  <br><sub>实际程序窗口，作品、账号和缩略图均为离线演示素材。</sub>
</p>

## 它能帮你做什么

- **分批整理收藏**　扫描可读取的作品和聊天媒体。若页面未返回完整内容，清单会提示需要核对。
- **先看清单，再决定下载**：先看标题、媒体类型和可用的缩略图，勾选后再下载。
- **粘贴就能认**：作品链接，或者从 App 里复制出来的整段分享文案，输入框下面立刻告诉你认出了什么。
- **不重复、能续上**：下过的文件校验后直接复用；中途暂停或断网，再点一次“下载所选”只补缺的。
- **文件井井有条**：每次下载放进一个文件夹，文件名以发布时间开头，按名称排序就是按时间排序。
- **账号只在你手里**：登录在程序打开的专用窗口里由你本人完成，数据只存在本机；遇到验证码、限流会停下来交给你。

## 支持的平台

| 平台 | 单条 | 作者作品 | 我的喜欢 | 收藏 / 收藏夹 | 说明 |
|---|---|---|---|---|---|
| X | ✅ | ✅（未实测） | ✅ | ✅（书签） | 不支持书签文件夹 |
| 小红书 | ✅ | ✅ | ✅ | ✅ | 专辑完整性需要单独核对 |
| 抖音 | ✅ | ✅ | ✅ | ✅ | 可用专用浏览器，指定收藏夹走 Edge 桥接 |
| 快手 | 试验入口 | — | — | — | 仅在有明确保存许可时尝试，电脑端实际保存尚未验证 |
| Telegram | ✅ 消息链接 | — | — | — | 频道、群、话题整段下载；聊天列表最多读 5000 个 |

各平台哪些已经实测、哪些还没有，见 [能力与限制](docs/capabilities.md)。

## 三种添加内容的方式

下载页顶部有三个入口，选一个就行。扫描只列出清单，不会自动下载。

**① 粘贴链接**：作品、作者主页、Telegram 频道或消息的链接都可以，整段分享文案也能直接粘贴。

<img src="docs/images/add-paste.png" width="900" alt="粘贴链接入口">

**② 收藏和喜欢**：选平台和内容，点“开始扫描”。小红书还可以先读出专辑列表，只扫描其中一个。默认只下载图片和视频，勾选“同时保存文案”后才会另存文案。

<img src="docs/images/add-favorites.png" width="900" alt="收藏和喜欢入口，可读取小红书专辑列表">

**③ Telegram 聊天**：读出你的频道、群和私聊（含已归档），搜索后选一个扫描；扫完可以直接换下一个。

<img src="docs/images/add-telegram.png" width="900" alt="Telegram 聊天入口">

## 抖音：从你自己的 Edge 发过来

通过 Edge 桥接时，抖音的**喜欢、收藏、收藏夹、作者作品**由你在自己的 Edge 里发送：在 Edge 打开列表 → 点页面右下角的“发送到统一媒体管理器” → “读取当前页” → “发送” → 回到程序勾选下载。

- 脚本只发送页面上已经显示的作品，不读取 Cookie、不调用抖音接口、不自动发送。
- 程序只在本机（127.0.0.1）接收，并且要配对令牌；Edge 里登录的账号和程序里的不一致时，会先让你确认。
- 一次性配置约 5 分钟，步骤见 [新手教程 · 抖音 Edge 桥接](docs/getting-started.md#4-抖音-edge-桥接)。只用 X、小红书、Telegram 的话可以跳过。

<img src="docs/images/douyin-bridge.png" width="900" alt="选择抖音收藏，查看 Edge 桥接设置入口">

## 四个页面

<table>
  <tr>
    <td width="50%" valign="top"><b>下载</b>：添加来源、看清单、勾选下载。<br><img src="docs/images/download-page.png" alt="下载页"></td>
    <td width="50%" valign="top"><b>账号</b>：X、小红书在专用窗口里登录；Telegram 扫码或手机号登录。<br><img src="docs/images/page-accounts.png" alt="账号页，可选择 Telegram 手机号或扫码登录"></td>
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
- **本地管理**　账号与下载记录保存在本机。用户发起的网页、下载和版本检查会访问对应服务。
- **总开关**：每次启动都是关闭的，不打开就不访问任何平台；关闭会停止程序启动的所有浏览器和下载进程。
- **不乱试**：遇到验证码、限流、登录失效会停下来交给你，不会自动反复重试。
- **干净卸载**：没有开机自启、托盘常驻、系统服务或计划任务，删除文件夹就卸载干净。
- **可以核对**：源码全部公开；从源码安装时，脚本下载的每个组件都先核对 SHA-256，不符就停止。

## 下载安装

### 免安装版（推荐）

1. 到 [Releases](https://github.com/Gangtiedaguanzi/UnifiedMediaHub/releases/latest) 下载 `UnifiedMediaHub-<版本号>-win-x64.zip`。
2. 解压到你自己的文件夹（例如“文档”或 D 盘），不要放进 `C:\Program Files`。
3. 核对发布页的 SHA-256 后双击 **双击启动.cmd**。遇到未确认的安全提示时请停止并核对来源。
4. 打开右上角的总开关，按 [新手教程](docs/getting-started.md) 试下载第一条。

本版使用电脑上已安装的 Edge 或 Chrome。新版界面把下载、账号、历史和设置放在同一条导航栏里。先扫描清单，再选择要保存的作品。抖音分批导入的条数、下载结果和清单完整性会分开显示。

### 开发与安装说明

安装、升级、回退及随包源码构建见[安装与更新](docs/install.md)。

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

通过桥接脚本 0.3.7，你可以在自己的 Edge 里确认当前列表和本批条数，再发送给程序。单条抖音作品仍然可以直接粘贴链接下载。
</details>

<details>
<summary><b>Windows 或杀毒软件拦截怎么办？</b></summary>

先确认 ZIP 来自项目发布页并核对文件摘要。若告警无法解释，请停止操作，不要关闭安全防护。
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

见[从随包源码构建](docs/install.md)。本版程序和桥接脚本均附带对应源码。下载组件及其修改记录见[组件说明](docs/third-party-notices.md)。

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

通过标准是输出末尾 `# fail 0`。上述测试使用离线合成数据。窗口截图使用同一套 WPF 界面与合成任务，风景缩略图为 AI 生成的演示素材。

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

UnifiedMediaHub is a Windows x64 desktop application for reviewing and saving media from your own lists. Scan first, choose items and check the results in history. The preview uses an existing Edge or Chrome installation for browser tasks. Kuaishou single links are experimental. The portable package includes the corresponding source and third-party notices.
