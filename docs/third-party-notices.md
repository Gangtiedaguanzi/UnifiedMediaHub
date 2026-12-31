# 随附组件与对应源码 · Windows 0.2.0-preview.2

主程序采用 GPL-3.0-only，全文见包根目录 `LICENSE`。各组件保留自己的许可证、声明和归属信息。

## 本次构建的源码

免安装包的版本目录下，`notices/UnifiedMediaHub-0.2.0-preview.2-source.zip` 包含主程序、Worker、桥接、引擎补丁、测试和构建说明。直接解压即可阅读。版本标识为 `v0.2.0-preview.2`。源码压缩包的 SHA-256 记录在 `notices/source-index.json`，与桌面程序和 Core 程序集的产品版本后缀一致。安装和构建说明见源码内的 `docs/install.md`。

## 浏览器与桥接

Windows 使用电脑上已安装的 Microsoft Edge 或 Google Chrome，优先 Edge。程序不会附带或自动安装浏览器。相关任务使用独立配置目录。此包仅适用于 Windows x64。

抖音桥接脚本 0.3.7 嵌入 `UnifiedMediaHub.Core.dll`。可读原件位于 `notices/bridge/umh-douyin-bridge.user.js`，校验程序会逐字节核对。脚本采用 GPL-3.0-only，全文见 `bridge/COPYING`。浏览器扩展由用户自行选择安装。jsdom 仅用于开发测试。

| 组件 | 版本 | 随附材料 |
|---|---|---|
| .NET / WPF | 10.0.13 | `notices/dotnet` 和 `notices/nuget` 内的许可证及声明 |
| Microsoft.Data.Sqlite / SQLitePCLRaw / SQLite | 10.0.13 / 2.1.13 | `notices/nuget` 内的包元数据与可用授权文本 |
| Node.js | 22.23.3 | `runtime/node/LICENSE` |
| Playwright 与 playwright-core | 1.64.1 | 各包内的 LICENSE、NOTICE 和 ThirdPartyNotices |
| gallery-dl | 1.32.20 | `runtime/engines/gallery-dl/LICENSE`，源码包、校验及来源记录见 `notices/gallery-dl` |
| 修改版 tdl | v0.20.4+umh.6 | `runtime/engines/tdl/LICENSE`，匹配的源码 ZIP 与构建资料见 `notices/tdl` |

Telegram 缩略图头部改用独立生成方案。历史版本的移植及测试样本涉及 gotd/td 和 Telegram Desktop，出处与署名保留在 `worker/THIRD-PARTY-ENGINE-NOTICES.txt`。
