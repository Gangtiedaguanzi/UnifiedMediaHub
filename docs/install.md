# 安装与更新

## Windows x64 免安装版

1. 从[发布页](https://github.com/Gangtiedaguanzi/UnifiedMediaHub/releases)选择本版的 `UnifiedMediaHub-0.2.0-preview.1-win-x64.zip`。在 PowerShell 运行下方命令，与发布页列出的 SHA-256 逐位比较。摘要不同或安全软件发出未确认的告警时，请停止。
2. 解压到一个新的可写文件夹。保留文件夹层级，双击根目录下的 `双击启动.cmd`。请勿直接在压缩包里运行。
3. 打开右上角总开关，按[新手教程](getting-started.md)尝试一条有权保存的作品。账号登录、扫码、扩展安装和配对由本人操作。

```powershell
Get-FileHash -LiteralPath .\UnifiedMediaHub-0.2.0-preview.1-win-x64.zip -Algorithm SHA256
```

这个包适用于 Windows 10/11 x64，包含 .NET 和下载组件。需要网页的任务使用本机已有的 Edge 或 Chrome。没有兼容浏览器时，相应功能不可用。抖音桥接另需用户脚本扩展。请勿把包含个人数据的文件夹提供给其他人。

## 从旧版更新

- 有正在运行或排队的任务时，先等待或暂停。备份原安装目录和数据，再用“设置”里的版本更新。只有发布页提供了新版本，程序才会列出它。
- 需要手动升级或恢复旧版本时，参阅[使用说明](usage.md)中的版本更新步骤。保留旧版本和更新前的数据备份，不要用新包覆盖原目录。
- 不再使用时退出程序。请先确认下载文件、账号和历史记录的保留需求，再决定是否移除对应目录。

## 从随包源码构建

版本目录中的 `notices/UnifiedMediaHub-0.2.0-preview.1-source.zip` 是对应源码。保留其原始文件用于核对摘要。将源码解压到新的工作目录。使用 PowerShell 7 和项目固定的 .NET SDK 10.0.402、Node.js 22.23.3。组件与 SHA-256 见 `scripts/runtime-manifest.json`。旧版 `setup.ps1` 的安装流程不适用于此版本。

在项目的 `.tooling/dotnet` 准备 SDK，在 `runtime/node` 准备 Node 和 npm，按 `worker` 与 `bridge` 目录的锁文件分别执行 `npm ci --ignore-scripts`。构建命令如下。

```powershell
$env:DOTNET_CLI_HOME = "$PWD\.cache\dotnet-home"
$env:NUGET_PACKAGES = "$PWD\.cache\nuget"
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$version = '0.2.0-preview.1'
$zip = "artifacts/preview-source/UnifiedMediaHub-$version-source.zip"
# 将随包提供、未经修改的源码压缩包放在上面的位置。核对 notices/source-index.json。
$revision = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
.\.tooling\dotnet\dotnet.exe publish src/UnifiedMediaHub.App/UnifiedMediaHub.App.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=false "-p:Version=$version" "-p:SourceRevisionId=$revision" "-p:PathMap=$PWD=/_/UnifiedMediaHub" -o artifacts/current-app
```

在核对过的同版本免安装包内，`runtime/engines` 包含 gallery-dl 和修改版 tdl，`runtime/node` 含 Node。可按原相对路径放入构建目录。将程序版本目录下的 `notices/gallery-dl` 和 `notices/tdl` 分别复制到构建目录中的 `artifacts/third-party/gallery-dl` 和 `artifacts/third-party/tdl`。上游版本、修改记录及许可证见[随附组件](third-party-notices.md)。在准备好上述材料后，于源码根目录运行：

```powershell
.\scripts\package.ps1 -Version $version -PreviewSourceSha256 $revision -InstallRoot artifacts/preview-install
```

产物位于 `artifacts/preview-install/releases/0.2.0-preview.1`。该操作不会切换在用版本。修改任意源码后，需要用对应的新源码包与新版本标识重新组装，不应继续使用之前的摘要。
