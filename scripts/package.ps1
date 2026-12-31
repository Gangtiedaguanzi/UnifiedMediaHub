param([Parameter(Mandatory)][string]$Version,[string]$AppStage='artifacts/current-app',[Parameter(Mandatory)][string]$InstallRoot,[switch]$Activate,[ValidateSet('none','after-shortcut')][string]$InjectFailure='none',[string]$PreviewSourceSha256)
$ErrorActionPreference='Stop'
$project=Split-Path $PSScriptRoot
if($Activate -or $InjectFailure -ne 'none'){throw 'Activation is disabled for this local experiment.'}
$preview=$PSBoundParameters.ContainsKey('PreviewSourceSha256')
$destination='artifacts/isolated-install'
$verification='local-unpublished'
if($preview){
 if($Version -cne '0.2.0-preview.2' -or $PreviewSourceSha256 -cnotmatch '^[a-f0-9]{64}$'){throw 'Invalid preview version or source digest.'}
 $destination='artifacts/preview-install'
 $verification='source-included'
}elseif($Version -cne 'rights-lab.1'){throw 'Invalid version. Use rights-lab.1 only.'}
$allowed=[IO.Path]::GetFullPath((Join-Path $project $destination))
$install=if([IO.Path]::IsPathRooted($InstallRoot)){[IO.Path]::GetFullPath($InstallRoot)}else{[IO.Path]::GetFullPath((Join-Path $project $InstallRoot))}
if($install.TrimEnd('\') -ine $allowed){throw "Only $destination is allowed."}
$install=$allowed
$app=if([IO.Path]::IsPathRooted($AppStage)){[IO.Path]::GetFullPath($AppStage)}else{[IO.Path]::GetFullPath((Join-Path $project $AppStage))}
if(-not $app.StartsWith((Join-Path $project 'artifacts\'),[StringComparison]::OrdinalIgnoreCase) -or $app.StartsWith($install,[StringComparison]::OrdinalIgnoreCase)){throw 'App stage must be isolated under project artifacts.'}
function Plain([string]$p){$current=$p;while($current){if(Test-Path -LiteralPath $current){if((Get-Item -LiteralPath $current -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Reparse destination rejected.'}};$next=Split-Path $current -Parent;if($next -eq $current){break};$current=$next}}
Plain $install
Plain $app
Plain (Join-Path $install 'releases')
if($preview){
 $archive="UnifiedMediaHub-$Version-source.zip"
 $sourceFile=Join-Path $project "artifacts/preview-source/$archive"
 Plain $sourceFile
 if((Get-FileHash -LiteralPath $sourceFile -Algorithm SHA256).Hash -ine $PreviewSourceSha256){throw 'Preview source archive mismatch.'}
 foreach($name in @('UnifiedMediaHub.dll','UnifiedMediaHub.Core.dll')){
  $binary=Join-Path $app $name;Plain $binary
  if([Diagnostics.FileVersionInfo]::GetVersionInfo($binary).ProductVersion -cne "$Version+$PreviewSourceSha256"){throw "Build/source mismatch: $name"}
 }
}
$mitNotices=@(
 @{source='.cache/nuget/microsoft.netcore.app.runtime.win-x64/10.0.13/LICENSE.TXT';relative='notices/nuget/MIT-Microsoft-NETCore.txt'},
 @{source='.cache/nuget/microsoft.windowsdesktop.app.runtime.win-x64/10.0.13/LICENSE';relative='notices/nuget/MIT-Microsoft-WindowsDesktop.txt'}
)
# Fail before creating release state or copying payloads if the pinned runtime
# terms no longer match the notice name. This is a packaging provenance gate.
foreach($notice in $mitNotices){
 $source=Join-Path $project $notice.source;Plain $source
 if((Get-Content -LiteralPath $source -TotalCount 1) -cne 'The MIT License (MIT)'){throw 'Pinned runtime license is not MIT; packaging stopped before destination changes.'}
}
$versions=Join-Path $install 'releases';[IO.Directory]::CreateDirectory($versions)|Out-Null
$final=Join-Path $versions $Version
if(Test-Path -LiteralPath $final){throw 'Version already exists; never overwrite releases.'}
$stage=Join-Path $versions ('.staging-'+$Version+'-'+[Guid]::NewGuid().ToString('N'));[IO.Directory]::CreateDirectory($stage)|Out-Null
function CopyPublic([string]$source,[string]$relative){
 if(-not [IO.Path]::IsPathRooted($source)){$source=Join-Path $project $source};$source=[IO.Path]::GetFullPath($source);if(-not $source.StartsWith($project+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Invalid source boundary.'}
 Plain $source
 $dest=Join-Path $stage $relative
 [IO.Directory]::CreateDirectory((Split-Path $dest -Parent))|Out-Null
 if((Get-Item -LiteralPath $source).PSIsContainer){Get-ChildItem -LiteralPath $source -Recurse -Force|ForEach-Object {if($_.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Public source contains reparse point.'}};[IO.Directory]::CreateDirectory($dest)|Out-Null;Get-ChildItem -LiteralPath $source -Force|ForEach-Object {Copy-Item -LiteralPath $_.FullName -Destination $dest -Recurse}}
 else {Copy-Item -LiteralPath $source -Destination $dest}
}
Get-ChildItem -LiteralPath $app -File|Where-Object Extension -ne '.pdb'|ForEach-Object {
 if($_.Name -notmatch '^([A-Za-z0-9._-]+\.dll|UnifiedMediaHub\.(exe|ico|deps\.json|runtimeconfig\.json)|createdump\.exe|LICENSE\.txt|ThirdPartyNotices\.txt)$'){throw 'Unexpected application output.'}
 CopyPublic $_.FullName $_.Name
}
foreach($p in @('worker/src','worker/package.json','worker/package-lock.json','worker/THIRD-PARTY-ENGINE-NOTICES.txt','worker/node_modules/playwright','worker/node_modules/playwright-core')){CopyPublic $p $p}
foreach($p in @('runtime/node/node.exe','runtime/node/LICENSE','runtime/engines/gallery-dl/gallery-dl.exe','runtime/engines/gallery-dl/LICENSE','runtime/engines/tdl/tdl.exe','runtime/engines/tdl/LICENSE')){CopyPublic $p $p}
foreach($p in @('docs/usage.md','docs/capabilities.md','docs/third-party-notices.md')){CopyPublic $p $p}
CopyPublic 'bridge/umh-douyin-bridge.user.js' 'notices/bridge/umh-douyin-bridge.user.js'
foreach($p in @('LICENSE','bridge/COPYING','THIRD-PARTY-NOTICES.md')){CopyPublic $p $p}
CopyPublic 'scripts/verify.ps1' 'maintenance/verify.ps1'
if($preview){
 CopyPublic 'scripts/activate.ps1' 'maintenance/activate.ps1'
 CopyPublic $sourceFile "notices/$archive"
 foreach($guide in @('docs/getting-started.md','docs/install.md')){CopyPublic $guide $guide}
}
CopyPublic 'artifacts/third-party/tdl/tdl-v0.20.4+umh.6-source.zip' 'notices/tdl/tdl-v0.20.4+umh.6-source.zip'
foreach($name in @('README.md','upstream.json','overlay-manifest.json','upstream.patch')){CopyPublic ('engines/tdl/'+$name) ('notices/tdl/'+$name)}
CopyPublic 'engines/tdl/README.md' 'runtime/engines/tdl/README-UMH.md'
foreach($name in @('gallery_dl-1.32.20.tar.gz','SHA256SUMS','provenance.json')){CopyPublic ('artifacts/third-party/gallery-dl/'+$name) ('notices/gallery-dl/'+$name)}
foreach($name in @('LICENSE.txt','ThirdPartyNotices.txt')){CopyPublic ('.tooling/dotnet/'+$name) ('notices/dotnet/'+$name)}
# Carry exact package attribution/license metadata without duplicate runtime archives.
$deps=Get-Content (Join-Path $project 'src/UnifiedMediaHub.Core/obj/project.assets.json') -Raw -Encoding UTF8|ConvertFrom-Json
foreach($dep in $deps.libraries.PSObject.Properties.Name){$pair=$dep.ToLowerInvariant().Split('/');$folder=Join-Path $project ('.cache/nuget/'+$pair[0]+'/'+$pair[1]);Get-ChildItem -LiteralPath $folder -File|Where-Object {$_.Name -match '\.nuspec$|license|notice|copyright|package\.md'}|ForEach-Object {CopyPublic $_.FullName ('notices/nuget/'+$dep+'/'+$_.Name)}}
CopyPublic 'worker/node_modules/playwright/LICENSE' 'notices/nuget/Apache-2.0.txt'
foreach($notice in $mitNotices){CopyPublic $notice.source $notice.relative}
CopyPublic '.tooling/dotnet/LICENSE.txt' 'notices/nuget/Microsoft-.NET-Library-License.txt'
$sourceIndex=[ordered]@{node='https://nodejs.org/dist/v22.23.3/';playwright='https://github.com/microsoft/playwright/tree/v1.64.1';mainProgram=[ordered]@{status='local-unpublished';source='private dev/0.2 checkout for this build, no published tag';instructions='docs/third-party-notices.md';license='LICENSE'};bridge=[ordered]@{delivery='embedded-and-source';resource='UnifiedMediaHub.Bridge.UserScript';source='notices/bridge/umh-douyin-bridge.user.js';license='bridge/COPYING'};galleryDl='https://codeberg.org/mikf/gallery-dl/releases/tag/v1.32.20';tdl='https://github.com/iyear/tdl/tree/v0.20.4';tdlModifiedSource='tdl/tdl-v0.20.4+umh.6-source.zip';sdk='https://builds.dotnet.microsoft.com/dotnet/Sdk/10.0.402/dotnet-sdk-10.0.402-win-x64.zip';scope='Local unpublished experiment only. Do not distribute.'}
if($preview){
 $sourceIndex.mainProgram=[ordered]@{status=$verification;source="notices/$archive";sha256=$PreviewSourceSha256;tag="v$Version";instructions='docs/third-party-notices.md';license='LICENSE'}
 $sourceIndex.scope='Windows x64 preview. Corresponding source is included offline.'
}
$sourceIndex|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $stage 'notices/source-index.json') -Encoding utf8
$entries=@(Get-ChildItem -LiteralPath $stage -File -Recurse|Sort-Object FullName|ForEach-Object {[ordered]@{path=$_.FullName.Substring($stage.TrimEnd('\').Length+1).Replace('\','/');bytes=$_.Length;sha256=(Get-FileHash -LiteralPath $_.FullName).Hash.ToLowerInvariant()}})
[ordered]@{schemaVersion=1;releaseId=$Version;verification=$verification;entryPoint='UnifiedMediaHub.exe';workerScript='worker/src/main.mjs';nodeExecutable='runtime/node/node.exe';browserPolicy='installed-only-v1';engineRoot='runtime/engines';galleryDlExecutable='runtime/engines/gallery-dl/gallery-dl.exe';tdlExecutable='runtime/engines/tdl/tdl.exe';files=$entries}|ConvertTo-Json -Depth 5|Set-Content -LiteralPath (Join-Path $stage 'release-manifest.json') -Encoding utf8
& (Join-Path $PSScriptRoot 'verify.ps1') -ReleaseRoot $stage|Out-Host
[IO.Directory]::Move($stage,$final)
& (Join-Path $PSScriptRoot 'verify.ps1') -ReleaseRoot $final|Out-Host
Write-Output $final
