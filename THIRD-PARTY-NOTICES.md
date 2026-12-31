# 第三方组件与许可证 · Windows 0.2.0-preview.2

本说明适用于 Windows x64 免安装包。主程序对应源码随包提供，可离线读取。主程序的 GPL-3.0-only 全文见 [LICENSE](LICENSE)，源码定位和包内组件清单见 [随附组件与对应源码](docs/third-party-notices.md)。以下是工程记录，不构成法律意见。

## 运行组件

| 组件 | 版本 | 许可及来源 |
|---|---|---|
| .NET 运行时、WPF | 10.0.13 | MIT，保留运行时和第三方声明 |
| Microsoft.Data.Sqlite | 10.0.13 | MIT |
| SQLitePCLRaw、SQLite | 2.1.13 | SQLitePCLRaw 为 Apache-2.0，SQLite 本体为公有领域 |
| [Node.js](https://nodejs.org/dist/v22.23.3/) | 22.23.3 | MIT，附依赖许可 |
| [Playwright 与 playwright-core](https://github.com/microsoft/playwright/tree/v1.64.1) | 1.64.1 | Apache-2.0，适用范围为运行库 |
| [gallery-dl](https://codeberg.org/mikf/gallery-dl/releases/tag/v1.32.20) | 1.32.20 | GPL-2.0-only |
| [tdl 上游](https://github.com/iyear/tdl/tree/v0.20.4)及本地修改 | v0.20.4+umh.6 | AGPL-3.0，保留原声明、补丁及对应源码 |

浏览器由用户预先安装。Windows 首选 Edge，备选 Chrome。macOS 首选 Chrome，备选 Edge。免安装包不包含浏览器，不自动下载安装浏览器，也不授予第三方浏览器或编解码器的分发权。

## 组件边界

- gallery-dl 与修改版 tdl 作为外部进程运行。按各自许可保留组件声明与源码包，重新分发或修改组合方式前应重新核对相关义务。独立进程本身不足以证明后续产品能改用专有许可。
- 抖音桥接脚本采用 GPL-3.0-only，嵌入 UnifiedMediaHub.Core.dll，免安装包的 [可读脚本](notices/bridge/umh-douyin-bridge.user.js) 与该资源逐字节核对。另附 [bridge/COPYING](bridge/COPYING)。若另行发布独立附件，也需核对该附件。
- Telegram 缩略图头部由独立方案生成。早期移植和回归样本来自 [gotd/td v0.140.0](https://github.com/gotd/td/blob/v0.140.0/telegram/thumbnail/thumbnail.go)，其上游注明参考 [Telegram Desktop](https://github.com/telegramdesktop/tdesktop/blob/v2.7.5/Telegram/SourceFiles/ui/image/image.cpp#L43)。历史及测试归属保留 Aleksandr Razumov 的 MIT 原文及 Telegram Desktop 贡献者的 GPL-3.0-or-later 来源。详见 [引擎与缩略图声明](worker/THIRD-PARTY-ENGINE-NOTICES.txt)。

## 开发与测试工具

.NET SDK 10.0.402 使用 MIT 及 Microsoft .NET Library License。Go 1.27.3 使用 BSD-3-Clause。xUnit 2.9.3、xunit.runner.visualstudio 4.0.1、Microsoft.NET.Test.Sdk 18.11.0 使用 Apache-2.0。jsdom 27.2.0 使用 MIT。开发测试工具不作为本实验运行组件分发。
