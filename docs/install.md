# 安装与更新

## Windows x64 免安装版

1. 打开[本版发布页](https://github.com/Gangtiedaguanzi/UnifiedMediaHub/releases/tag/v0.2.0-preview.2)，下载 `UnifiedMediaHub-0.2.0-preview.2-win-x64.zip` 和 `SHA256SUMS.txt`。
2. 在下载目录打开 PowerShell，运行下方命令，将结果与清单中同名 ZIP 的 SHA-256 逐位核对。摘要不符或遇到无法确认的安全警告时，请先停止。
3. 将整个 ZIP 解压到一个新的可写文件夹，保留 `CURRENT.txt` 和 `releases` 的相对位置。双击根目录的 `双击启动.cmd`，按[新手教程](getting-started.md)开始。

```powershell
Get-FileHash -LiteralPath .\UnifiedMediaHub-0.2.0-preview.2-win-x64.zip -Algorithm SHA256
```

适用于 Windows 10 / 11 x64，包内已包含 .NET 和下载组件。需要网页时，程序在系统标准安装位置优先查找 Microsoft Edge，其次是 Google Chrome。如果只在个人目录或自定义位置安装，程序可能无法识别。抖音指定收藏夹另需 Edge 用户脚本扩展。

## 从旧版更新

先结束运行中和排队中的任务，退出程序，备份整个原目录和另存的下载文件。再打开旧版，在「设置 → 版本更新」点「检查更新」。核对版本号，点「下载并安装」，完成后重启。

想先单独试用时，将新版解压到另一个空目录。请保留原目录和备份。手动升级或回退见[使用说明](usage.md#更新与回退)。切换程序版本不会回滚共用数据。

停用时先确认下载文件、账号与历史记录的保留需求。退出后再移除不需要的目录，桥接脚本请在浏览器扩展中单独管理。

## 从随包源码构建

版本目录中的 `notices/UnifiedMediaHub-0.2.0-preview.2-source.zip` 是对应源码。保留其原始文件用于核对摘要。将源码解压到新的工作目录。使用 PowerShell 7 和项目固定的 .NET SDK 10.0.402、Node.js 22.23.3。组件与 SHA-256 见 `scripts/runtime-manifest.json`。旧版 `setup.ps1` 的安装流程不适用于此版本。

在项目的 `.tooling/dotnet` 准备 SDK，在 `runtime/node` 准备 Node 和 npm，按 `worker` 与 `bridge` 目录的锁文件分别执行 `npm ci --ignore-scripts`。构建命令如下。

```powershell
$env:DOTNET_CLI_HOME = "$PWD\.cache\dotnet-home"
$env:NUGET_PACKAGES = "$PWD\.cache\nuget"
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$version = '0.2.0-preview.2'
$zip = "artifacts/preview-source/UnifiedMediaHub-$version-source.zip"
# 将随包提供、未经修改的源码压缩包放在上面的位置。核对 notices/source-index.json。
$revision = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
.\.tooling\dotnet\dotnet.exe publish src/UnifiedMediaHub.App/UnifiedMediaHub.App.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=false "-p:Version=$version" "-p:SourceRevisionId=$revision" "-p:PathMap=$PWD=/_/UnifiedMediaHub" -o artifacts/current-app
```

在核对过的同版本免安装包内，`runtime/engines` 包含 gallery-dl 和修改版 tdl，`runtime/node` 含 Node。可按原相对路径放入构建目录。将程序版本目录下的 `notices/gallery-dl` 和 `notices/tdl` 分别复制到构建目录中的 `artifacts/third-party/gallery-dl` 和 `artifacts/third-party/tdl`。上游版本、修改记录及许可证见[随附组件](third-party-notices.md)。在准备好上述材料后，于源码根目录运行：

```powershell
.\scripts\package.ps1 -Version $version -PreviewSourceSha256 $revision -InstallRoot artifacts/preview-install
```

产物位于 `artifacts/preview-install/releases/0.2.0-preview.2`。该操作不会切换在用版本。修改任意源码后，需要用对应的新源码包与新版本标识重新组装，不应继续使用之前的摘要。
