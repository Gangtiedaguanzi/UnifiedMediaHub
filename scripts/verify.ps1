param([Parameter(Mandatory)][string]$ReleaseRoot)
$ErrorActionPreference='Stop'
$release=[IO.Path]::GetFullPath($ReleaseRoot)
function AssertPlain([string]$p){
 $current=$p
 while($current){
  try{
   $attributes=[IO.File]::GetAttributes($current)
   if($attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Package reparse point rejected.'}
  }catch [IO.FileNotFoundException],[IO.DirectoryNotFoundException]{
   # Missing paths are checked by the existing content validation below.
  }
  $parent=[IO.Path]::GetDirectoryName($current);if($parent -eq $current){break};$current=$parent
 }
}
AssertPlain $release
$manifestFile=Join-Path $release 'release-manifest.json'
$manifest=Get-Content -LiteralPath $manifestFile -Raw -Encoding UTF8|ConvertFrom-Json
$preview=$manifest.releaseId -ceq '0.2.0-preview.2' -and $manifest.verification -ceq 'source-included'
$lab=$manifest.releaseId -ceq 'rights-lab.1' -and $manifest.verification -ceq 'local-unpublished'
if($manifest.schemaVersion -ne 1 -or -not ($lab -or $preview) -or
   $manifest.browserPolicy -cne 'installed-only-v1' -or $manifest.PSObject.Properties['browserExecutable'] -or
   $manifest.entryPoint -cne 'UnifiedMediaHub.exe' -or $manifest.workerScript -cne 'worker/src/main.mjs' -or
   $manifest.nodeExecutable -cne 'runtime/node/node.exe' -or $manifest.engineRoot -cne 'runtime/engines' -or
   $manifest.galleryDlExecutable -cne 'runtime/engines/gallery-dl/gallery-dl.exe' -or
   $manifest.tdlExecutable -cne 'runtime/engines/tdl/tdl.exe'){throw 'Invalid package interface.'}
$expected=@{}
foreach($entry in $manifest.files){
 $relative=[string]$entry.path
 if([IO.Path]::IsPathRooted($relative) -or $relative.Contains(':') -or $relative.Split('/') -contains '..'){throw 'Invalid manifest path.'}
 if($relative -match '\\|(^|/)(\.|)(/|$)' -or $relative -match '(^|/)(private|data|\.cache|\.tooling|npm|tests|fixtures|browsers?|chrome-win\w+|chrome-mac\w+|chromium[-_].*|[^/]*\.app)(/|$)' -or
    ($relative -match '(^|/)(chrome|msedge|chromium|Google Chrome( for Testing)?|Microsoft Edge|headless_shell|chrome[-_].*|chromedriver|firefox|activate\.ps1)(\.[^/]*)?$' -and
      -not ($preview -and $relative -ceq 'maintenance/activate.ps1')) -or
    ($relative -match '\.user\.js$' -and $relative -cne 'notices/bridge/umh-douyin-bridge.user.js') -or ($relative -match '\.exe$' -and $relative -notin @($manifest.entryPoint,$manifest.nodeExecutable,$manifest.galleryDlExecutable,$manifest.tdlExecutable,'createdump.exe'))){throw 'Forbidden runtime content.'}
 $file=[IO.Path]::GetFullPath((Join-Path $release $relative))
 if(-not $file.StartsWith($release.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Package boundary escape.'}
 AssertPlain $file
 if($expected.ContainsKey($relative)){throw 'Duplicate manifest entry.'};$expected[$relative]=$true
 $actual=Get-Item -LiteralPath $file
 if($actual.PSIsContainer -or $actual.Length -ne $entry.bytes -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $entry.sha256){throw "Package content mismatch: $relative"}
}
$actualItems=@(Get-ChildItem -LiteralPath $release -Recurse -Force)
foreach($item in $actualItems){if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected package reparse point.'}}
$actualFiles=@($actualItems|Where-Object {-not $_.PSIsContainer})
$prefix=$release.TrimEnd('\')+'\'
foreach($file in $actualFiles){
 $full=[IO.Path]::GetFullPath($file.FullName)
 if(-not $full.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)){throw 'Package boundary escape.'}
 # Substring is safe only after the canonical directory-prefix check above;
 # unlike Path.GetRelativePath it is also available in Windows PowerShell 5.1.
 $relative=$full.Substring($prefix.Length).Replace('\','/')
 if($relative -ne 'release-manifest.json' -and -not $expected.ContainsKey($relative)){throw "Unexpected release file: $relative"}
}
if($actualFiles.Count -ne $expected.Count+1){throw 'File count mismatch.'}
$requiredFiles=@($manifest.entryPoint,$manifest.nodeExecutable,$manifest.workerScript,$manifest.galleryDlExecutable,$manifest.tdlExecutable,
 'LICENSE','bridge/COPYING','UnifiedMediaHub.Core.dll','notices/bridge/umh-douyin-bridge.user.js','THIRD-PARTY-NOTICES.md','docs/third-party-notices.md','notices/source-index.json','worker/THIRD-PARTY-ENGINE-NOTICES.txt',
 'runtime/node/LICENSE','runtime/engines/tdl/LICENSE','runtime/engines/gallery-dl/LICENSE','worker/node_modules/playwright/LICENSE','worker/node_modules/playwright-core/LICENSE',
 'notices/nuget/Apache-2.0.txt','notices/nuget/Microsoft-.NET-Library-License.txt','notices/dotnet/ThirdPartyNotices.txt',
 'worker/node_modules/playwright/NOTICE','worker/node_modules/playwright-core/NOTICE','worker/node_modules/playwright/ThirdPartyNotices.txt','worker/node_modules/playwright-core/ThirdPartyNotices.txt',
 'notices/tdl/tdl-v0.20.4+umh.6-source.zip','notices/gallery-dl/gallery_dl-1.32.20.tar.gz','notices/dotnet/LICENSE.txt','notices/nuget/MIT-Microsoft-NETCore.txt','notices/nuget/MIT-Microsoft-WindowsDesktop.txt')
if($preview){
 $archive="notices/UnifiedMediaHub-$($manifest.releaseId)-source.zip"
 $requiredFiles+=@('UnifiedMediaHub.dll','maintenance/verify.ps1','maintenance/activate.ps1','docs/getting-started.md',$archive)
}
foreach($required in $requiredFiles){
 if(-not $expected.ContainsKey($required) -or (Get-Item -LiteralPath (Join-Path $release $required)).Length -eq 0){throw "Required file missing or empty: $required"}
}
foreach($notice in @('LICENSE','bridge/COPYING')){
 if((Get-FileHash -LiteralPath (Join-Path $release $notice) -Algorithm SHA256).Hash -ne '230184F60BAE2FEAF244F10A8BAC053C8FF33A183BCC365B4D8B876D2B7F4809'){throw 'Required GPL license altered.'}
}
$index=Get-Content -LiteralPath (Join-Path $release 'notices/source-index.json') -Raw -Encoding UTF8|ConvertFrom-Json
if($index.PSObject.Properties['browser'] -or $index.mainProgram.status -cne $manifest.verification -or $index.mainProgram.license -cne 'LICENSE' -or $index.mainProgram.instructions -cne 'docs/third-party-notices.md' -or $index.bridge.delivery -cne 'embedded-and-source' -or $index.bridge.resource -cne 'UnifiedMediaHub.Bridge.UserScript' -or $index.bridge.source -cne 'notices/bridge/umh-douyin-bridge.user.js' -or $index.bridge.license -cne 'bridge/COPYING'){throw 'Required source index is invalid.'}
if($preview){
 $digest=(Get-FileHash -LiteralPath (Join-Path $release $archive) -Algorithm SHA256).Hash.ToLowerInvariant()
 if($index.mainProgram.source -cne $archive -or $index.mainProgram.sha256 -cne $digest -or $index.mainProgram.tag -cne "v$($manifest.releaseId)"){throw 'Invalid source archive reference.'}
 foreach($name in @('UnifiedMediaHub.dll','UnifiedMediaHub.Core.dll')){
  if([Diagnostics.FileVersionInfo]::GetVersionInfo((Join-Path $release $name)).ProductVersion -cne "$($manifest.releaseId)+$digest"){throw "Build/source mismatch: $name"}
 }
}
# The installed updater invokes Windows PowerShell 5.1. Read metadata only,
# without loading application code for execution or locking the installed files.
if($PSVersionTable.PSVersion.Major -eq 5){
 $assembly=[Reflection.Assembly]::ReflectionOnlyLoad([IO.File]::ReadAllBytes((Join-Path $release 'UnifiedMediaHub.Core.dll')))
 $resource=$index.bridge.resource
 $info=$assembly.GetManifestResourceInfo($resource)
 if(@($assembly.GetManifestResourceNames() | Where-Object {$_ -ceq $resource}).Count -ne 1 -or
    -not $info -or $info.FileName -or $info.ReferencedAssembly -or
    -not ($info.ResourceLocation -band [Reflection.ResourceLocation]::Embedded)){throw 'Invalid bridge resource.'}
 $stream=$assembly.GetManifestResourceStream($resource)
 try{
  if(-not $stream -or $stream.Length -le 0 -or $stream.Length -gt 4194304){throw 'Invalid bridge length.'}
  if((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -cne (Get-FileHash -LiteralPath (Join-Path $release $index.bridge.source) -Algorithm SHA256).Hash){throw 'Bridge source mismatch.'}
 }finally{if($stream){$stream.Dispose()}}
}else{
# Read the resource as data only. PowerShell 7, System.Reflection.Metadata.
$fs=[IO.File]::OpenRead((Join-Path $release 'UnifiedMediaHub.Core.dll'))
$pe=$null
try {
 $pe=[Reflection.PortableExecutable.PEReader]::new($fs)
 $md=[Reflection.Metadata.PEReaderExtensions]::GetMetadataReader($pe)
 $matchesFound=0
 foreach($handle in $md.ManifestResources){
  $res=$md.GetManifestResource($handle)
  if($md.GetString($res.Name) -cne $index.bridge.resource){continue}
  if(-not $res.Implementation.IsNil){throw 'Bridge resource is not embedded.'}
  $area=$pe.PEHeaders.CorHeader.ResourcesDirectory
  if($res.Offset -gt $area.Size-4){throw 'Invalid resource location.'}
  $block=$pe.GetSectionData([int]($area.RelativeVirtualAddress+$res.Offset))
  $length=[BitConverter]::ToInt32([byte[]]$block.GetContent(0,4),0)
  if($length -le 0 -or $length -gt 4194304 -or $length -gt ($area.Size-$res.Offset-4)){throw 'Invalid bridge length.'}
  [byte[]]$body=$block.GetContent(4,$length)
  $hash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($body))
  if($hash -cne (Get-FileHash -LiteralPath (Join-Path $release $index.bridge.source) -Algorithm SHA256).Hash){throw 'Bridge source mismatch.'}
  $matchesFound++
 }
 if($matchesFound -ne 1){throw 'Missing or ambiguous bridge resource.'}
} finally {if($pe){$pe.Dispose()};$fs.Dispose()}
}
[pscustomobject]@{releaseId=$manifest.releaseId;files=$actualFiles.Count;bytes=($actualFiles|Measure-Object Length -Sum).Sum;manifestSha256=(Get-FileHash -LiteralPath $manifestFile).Hash;status='hashes-verified'}
