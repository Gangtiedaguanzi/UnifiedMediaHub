import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {rejectLinks} from './paths.mjs';
import { isolatedProcess } from './engines.mjs';
import { expandStripped } from './stripped-jpeg.mjs';
const MAX=24*1024;
function base64(s){
  if(typeof s!=='string'||s.length>Math.ceil(MAX/3)*4||s.length%4||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(s)) return null;
  const b=Buffer.from(s,'base64');return b.length && b.length<=MAX && b.toString('base64')===s?b:null;
}
function dimensions(b,mime){
  if(mime==='image/png') return b.length>=33 && b.toString('ascii',12,16)==='IHDR' ? [b.readUInt32BE(16),b.readUInt32BE(20)] : null;
  for(let i=2;i+8<b.length;){
    if(b[i++]!==255) return null; const marker=b[i++];
    if(marker===0xda || marker===0xd9) break;
    const length=b.readUInt16BE(i); if(length<2 || i+length>b.length) return null;
    if([0xc0,0xc1,0xc2].includes(marker)) return [b.readUInt16BE(i+5),b.readUInt16BE(i+3)];
    i+=length;
  }
  return null;
}
function raster(b){
  const mime=b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))?'image/png':b[0]===255 && b[1]===216 && b.at(-2)===255 && b.at(-1)===217?'image/jpeg':null;
  if(!mime || b.length>MAX) return null;
  const size=dimensions(b,mime);
  return size && size.every(x=>x>0 && x<=1024)?{bytes:b,mime}:null;
}
export function thumbnailCandidate(raw){
  const sizes=raw?.Media?.Photo?.Sizes ?? raw?.Media?.Document?.Thumbs;
  if(!Array.isArray(sizes)) return null;
  const rows=sizes.slice(0,16).filter(row=>row && typeof row==='object');
  // Prefer a complete inline image. Type j is a vector, never image data.
  for(const stripped of [false,true]){
    for(const row of rows){
      if(row.Type==='j' || (row.Type==='i')!==stripped)continue;
      const encoded=base64(row.Bytes);
      if(!encoded)continue;
      const bytes=stripped ? expandStripped(encoded) : encoded;
      const candidate=bytes && raster(bytes);
      if(candidate)return candidate;
    }
  }
  return null;
}
// Only fixed helpers, no command search. The signed macOS helper is a separate
// build product and must pass native tests before a Mac release.
export function decoderCommand(os=process.platform) {
  if(os==='darwin')return {
    executable:fileURLToPath(new URL('../../../runtime/helpers/umh-image-check',import.meta.url)),
    args:[]
  };
  if(os!=='win32')return null;
  // WPF may recover partial images. Enforce the same outer framing as the
  // ImageIO helper before asking WPF to decode the first frame.
  const script=String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
Add-Type -AssemblyName PresentationCore
[Console]::Out.WriteLine('ready')
while (($s=[Console]::In.ReadLine()) -cne 'end') {
  if ($null -eq $s) { break }
  $ok=$false
  $m=$null
  try {
    if (!$s.Length -or $s.Length -gt 32768) { throw 'size' }
    $b=[Convert]::FromBase64String($s)
    if ($b.Length -gt 24576 -or [Convert]::ToBase64String($b) -cne $s) { throw 'encoding' }
    $jpeg=$b.Length -ge 4 -and $b[0] -eq 255 -and $b[1] -eq 216 -and $b[-2] -eq 255 -and $b[-1] -eq 217
    $png=$b.Length -ge 20 -and [BitConverter]::ToString($b,0,8) -ceq '89-50-4E-47-0D-0A-1A-0A' -and [BitConverter]::ToString($b,($b.Length-12),12) -ceq '00-00-00-00-49-45-4E-44-AE-42-60-82'
    if (!$jpeg -and !$png) { throw 'format' }
    $m=[IO.MemoryStream]::new($b,$false)
    $d=[Windows.Media.Imaging.BitmapDecoder]::Create($m,[Windows.Media.Imaging.BitmapCreateOptions]::None,[Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
    if (($jpeg -and $d -isnot [Windows.Media.Imaging.JpegBitmapDecoder]) -or ($png -and $d -isnot [Windows.Media.Imaging.PngBitmapDecoder])) { throw 'format' }
    $f=$d.Frames[0]
    if ($f.PixelWidth -gt 0 -and $f.PixelWidth -le 1024 -and $f.PixelHeight -gt 0 -and $f.PixelHeight -le 1024) {
      $pixels=New-Object byte[] ($f.PixelHeight*$f.PixelWidth*4)
      $f.CopyPixels($pixels,$f.PixelWidth*4,0)
      $ok=$true
    }
  } catch {
    $ok=$false
  } finally {
    if ($m) { $m.Dispose() }
  }
  [Console]::Out.WriteLine($(if($ok){'true'}else{'false'}))
}
`;
  return {
    executable:path.win32.join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),
    args:['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')]
  };
}

// One finite owned process per batch. Image bytes travel over stdin only.
export async function decodeThumbnails(candidates,{root,signal}){
  if(!candidates.some(Boolean))return candidates.map(()=>null);
  const results=[];
  const command=decoderCommand();
  if(!command)return candidates.map(()=>null);
  try{
    await rejectLinks(command.executable);
    await isolatedProcess({...command,root,signal,timeoutMs:60000,maxOutput:65536,onLine:async(line,write)=>{
      if(line==='ready'){
        for(const c of candidates)await write((c?.bytes.toString('base64')??'')+'\n');
        await write('end\n');
      }else if(line==='true'||line==='false')results.push(line==='true');
      else throw new Error('invalid_decoder_output');
    }});
    if(results.length!==candidates.length)return candidates.map(()=>null);
    return candidates.map((c,i)=>c&&results[i]?`data:${c.mime};base64,${c.bytes.toString('base64')}`:null);
  }catch(e){if(signal?.aborted)throw e;return candidates.map(()=>null);}
}
