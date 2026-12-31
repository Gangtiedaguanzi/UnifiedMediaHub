# 统一媒体管理器 · 收藏在各处，整理到一处

<p align="center">
  <a href="https://github.com/Gangtiedaguanzi/UnifiedMediaHub/releases/latest"><strong>下载 Windows 免安装版 ↗</strong></a>　·　<a href="docs/getting-started.md">第一次使用</a>　·　<a href="docs/capabilities.md">平台指南</a>　·　<a href="#english-summary">English</a>
</p>

**统一媒体管理器**把散落在收藏夹、喜欢列表和聊天里的图片与视频，按任务整理到你的电脑。先看清单，选好再存。免费开源，适用于 Windows 10 / 11 x64。

## 从快手保存视频或图集

复制一条快手作品的分享文字，粘贴到「下载」页。扫出清单后，核对作品，勾选并点「下载所选」。视频会从当前可用的版本中自动选档，图集按原顺序逐张保存。

[快手单条保存指南](docs/usage.md#快手单条视频与图集)

## 想留哪几条，就勾哪几条

从抖音、小红书或 X 打开收藏和喜欢，也可以从 Telegram 选择聊天。小红书默认保存图片和视频，想把标题和正文一起留下，再勾选「同时保存文案」。

![小红书示例清单。8 条收藏选中 5 条，可对照缩略图、媒体数量和保存状态。](docs/images/download-page.png)

**中途停了，从原任务接着存。** 打开[历史](docs/images/page-history.png)，看看已经保存了多少个文件。重新打开清单，核对勾选范围，再点「下载所选」。程序会检查已有文件，优先复用校验通过的副本，补存缺项。

<sub>界面图截自 Windows 程序，任务为离线示例。封面和风景缩略图使用 AI 生成素材。</sub>

## 第一次使用

1. 在[发布页](https://github.com/Gangtiedaguanzi/UnifiedMediaHub/releases/latest)下载文件名以 `-win-x64.zip` 结尾的附件，按[安装说明](docs/install.md)核对文件摘要。
2. 完整解压到新的可写文件夹，双击 `双击启动.cmd`。在「设置」里确认下载位置，在下载页点「开启总开关」。
3. 粘贴一条有权保存的作品链接，点「识别并扫描」。勾选后点「下载所选」，完成后点「打开文件夹」。

## 常用入口

[新手教程](docs/getting-started.md) · [平台指南](docs/capabilities.md) · [抖音 Edge 桥接](docs/getting-started.md#4-抖音-edge-桥接) · [更新与回退](docs/usage.md#更新与回退)

需要网页时，程序优先使用本机已有的 Edge，其次是 Chrome。登录和扫码由你本人完成。反馈问题请到 [Issues](https://github.com/Gangtiedaguanzi/UnifiedMediaHub/issues)，先移除账号、作品链接和私人内容。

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

- 本程序只用于下载**你自己有权访问、并有权保存**的内容。收藏或点赞不代表获得保存许可。下载、保存或再分发他人作品，可能需要作者授权。
- 使用前请阅读并遵守各平台的用户协议与开发者条款（快手、X、抖音、小红书、Telegram）。部分平台不允许自动化访问或批量下载；是否使用、如何使用，由使用者自行判断并承担责任。
- 程序不绕过验证码、不破解加密、不共享账号；遇到平台限制会停下来交给你。
- 平台网页经常变化，功能可能随时失效。
- 本项目与上述平台没有任何关联，也没有得到它们的认可。

## 许可证

本项目以 **GPL-3.0-only** 发布，全文见 [LICENSE](LICENSE)。例外：

- `engines/tdl/`：对上游 tdl 的修改，按上游要求使用 AGPL-3.0（见 `engines/tdl/LICENSE`）。
- `bridge/`：GPL-3.0-only（见 `bridge/COPYING`），与项目一致。

随附第三方组件及其许可证见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

## English summary

UnifiedMediaHub is a free, open-source media organizer for Windows x64. Review a list, choose what to save and return to the same task to fill in missing files. Paste a Kuaishou share link to save a permitted video or photo set. Browser tasks use an existing installation of Edge or Chrome. The portable package includes the corresponding source and third-party notices.
