# Offline package contract, with synthetic executables that are never run.
$ErrorActionPreference='Stop'
$base=Split-Path $PSScriptRoot
$lab=Join-Path $base ('artifacts/rights-package-test-'+[Guid]::NewGuid().ToString('N'))
$install=Join-Path $lab 'artifacts/isolated-install'
$release=Join-Path $install 'releases/rights-lab.1'
function WriteFixture([string]$name,[string]$data='synthetic-no-code'){
 $file=Join-Path $lab $name
 [IO.Directory]::CreateDirectory((Split-Path $file -Parent))|Out-Null
 [IO.File]::WriteAllText($file,$data)
}
foreach($p in @('scripts/package.ps1','scripts/verify.ps1','LICENSE','bridge/COPYING','bridge/umh-douyin-bridge.user.js')){
 WriteFixture $p
 Copy-Item -LiteralPath (Join-Path $base $p) -Destination (Join-Path $lab $p) -Force
}
foreach($p in @('.cache/nuget/microsoft.netcore.app.runtime.win-x64/10.0.13/LICENSE.TXT','.cache/nuget/microsoft.windowsdesktop.app.runtime.win-x64/10.0.13/LICENSE')){
 WriteFixture $p 'The MIT License (MIT)'
}
WriteFixture 'src/UnifiedMediaHub.Core/obj/project.assets.json' '{"libraries":{}}'
foreach($p in @('artifacts/app/UnifiedMediaHub.exe','worker/src/main.mjs','worker/package.json','worker/package-lock.json','worker/THIRD-PARTY-ENGINE-NOTICES.txt','runtime/node/node.exe','runtime/node/LICENSE','runtime/engines/gallery-dl/gallery-dl.exe','runtime/engines/gallery-dl/LICENSE','runtime/engines/tdl/tdl.exe','runtime/engines/tdl/LICENSE','docs/usage.md','docs/capabilities.md','docs/third-party-notices.md','THIRD-PARTY-NOTICES.md','artifacts/third-party/tdl/tdl-v0.20.4+umh.6-source.zip','.tooling/dotnet/LICENSE.txt','.tooling/dotnet/ThirdPartyNotices.txt','runtime/browsers/chromium-1248/chrome-win64/chrome.exe','runtime/browsers/chromium-1248/chrome-win64/ABOUT','scripts/activate.ps1')){
 WriteFixture $p
}
foreach($name in @('playwright','playwright-core')){foreach($p in @('LICENSE','NOTICE','ThirdPartyNotices.txt')){WriteFixture "worker/node_modules/$name/$p"}}
foreach($p in @('chrome-credits.html','chrome-credits.txt','chrome-terms.html','chrome-terms.txt')){WriteFixture "artifacts/third-party/browser-notices/$p"}
foreach($p in @('README.md','upstream.json','overlay-manifest.json','upstream.patch')){WriteFixture "engines/tdl/$p"}
foreach($p in @('gallery_dl-1.32.20.tar.gz','SHA256SUMS','provenance.json')){WriteFixture "artifacts/third-party/gallery-dl/$p"}
# Real published lab assembly as data only. It must embed the same source.
Copy-Item -LiteralPath (Join-Path $base 'artifacts/current-app/UnifiedMediaHub.Core.dll') -Destination (Join-Path $lab 'artifacts/app/UnifiedMediaHub.Core.dll')
$build=Join-Path $lab 'scripts/package.ps1'
$check=Join-Path $lab 'scripts/verify.ps1'
function AssertRejected([scriptblock]$operation,[string]$reason){
 try{& $operation | Out-Null}catch{if($_.Exception.Message -notmatch $reason){throw};return}
 throw "Unexpected acceptance: $reason"
}
& $build -InstallRoot $install -Version rights-lab.1 -AppStage artifacts/app | Out-Null
$mf=Join-Path $release 'release-manifest.json'
$m=Get-Content -LiteralPath $mf -Encoding UTF8 -Raw|ConvertFrom-Json
if($m.browserPolicy -cne 'installed-only-v1' -or $m.PSObject.Properties['browserExecutable']){throw 'Expected installed-only policy without browserExecutable'}
$embeddedSource=Join-Path $release 'notices/bridge/umh-douyin-bridge.user.js'
if(-not (Test-Path -LiteralPath $embeddedSource)){throw 'Bridge source missing from local package.'}
if(Test-Path -LiteralPath "$release/runtime/browsers"){throw 'Browser copied from runtime'}
if(Test-Path -LiteralPath "$release/maintenance/activate.ps1"){throw 'Unexpected activator'}
& $check -ReleaseRoot $release | Out-Null
AssertRejected {& $build -InstallRoot $install -Version rights-lab.1 -Activate} 'Activation'
AssertRejected {& $build -InstallRoot "$lab/artifacts/other" -Version rights-lab.1} 'isolated-install'
AssertRejected {& $build -InstallRoot $install -Version 'bad-version'} 'Invalid version'
function RefreshManifest{
 $m.files=@(Get-ChildItem -LiteralPath $release -Recurse -File -Force | Where-Object FullName -ne $mf | ForEach-Object {
  [ordered]@{path=$_.FullName.Substring($release.Length+1).Replace('\','/');bytes=$_.Length;sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash}
 })
 $m|ConvertTo-Json -Depth 6|Set-Content -LiteralPath $mf -Encoding UTF8
}
[IO.File]::AppendAllText($embeddedSource,'// test drift')
RefreshManifest
AssertRejected { & $check -ReleaseRoot $release } 'Bridge source mismatch'
Copy-Item -LiteralPath (Join-Path $lab 'bridge/umh-douyin-bridge.user.js') -Destination $embeddedSource -Force
RefreshManifest
& $check -ReleaseRoot $release | Out-Null
foreach($missing in @('notices/bridge/umh-douyin-bridge.user.js','LICENSE','bridge/COPYING','runtime/engines/tdl/LICENSE','notices/source-index.json')){
 $file=Join-Path $release $missing
 $saved=Join-Path $lab 'saved-mock'
 Move-Item -LiteralPath $file -Destination $saved
 RefreshManifest
 AssertRejected { & $check -ReleaseRoot $release } 'Required'
 Move-Item -LiteralPath $saved -Destination $file
}
$m|Add-Member -MemberType NoteProperty -Name browserExecutable -Value 'anything'
RefreshManifest
AssertRejected {& $check -ReleaseRoot $release} 'Invalid package interface'
$m.PSObject.Properties.Remove('browserExecutable')
RefreshManifest
& $check -ReleaseRoot $release | Out-Null
$license=Join-Path $release 'LICENSE'
[IO.File]::WriteAllText($license,'truncated license')
RefreshManifest
AssertRejected {& $check -ReleaseRoot $release} 'Required GPL license altered'
Copy-Item -LiteralPath (Join-Path $lab 'LICENSE') -Destination $license -Force
WriteFixture 'artifacts/isolated-install/releases/rights-lab.1/vendor/chrome.exe'
RefreshManifest
AssertRejected {& $check -ReleaseRoot $release} 'Forbidden'
Move-Item -LiteralPath (Join-Path $release 'vendor/chrome.exe') -Destination (Join-Path $lab 'mock-browser')
RefreshManifest
& $check -ReleaseRoot $release | Out-Null
WriteFixture 'artifacts/isolated-install/releases/rights-lab.1/runtime/browsers/arbitrary/alternate.dat'
RefreshManifest
AssertRejected {& $check -ReleaseRoot $release} 'Forbidden'
'PASS synthetic package, isolation, missing notices, policy and browser injection after rehash'
