import {preflight,rollingSpace,requireSpace} from './storage-budget.mjs';
import path from "node:path";
import { open, link as fsLink, rm, lstat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { registerOwnedTemp } from './owned-temps.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {checkKuaishouFile} from './kuaishou-file.mjs';
import {
  contentKey,
  relativeMediaPath,
  safeDirectory,
  rejectLinks,
} from "./paths.mjs";

export function cookieHeader(cookies, target) {
  const u = new URL(target);
  return cookies
    .filter((c) => {
      const domain = c.domain?.replace(/^\./, "").toLowerCase();
      const host = u.hostname.toLowerCase();
      const matches = c.domain?.startsWith(".")
        ? host === domain || host.endsWith("." + domain)
        : host === domain;
      const cookiePath = c.path || "/";
      return (
        matches &&
        (!c.secure || u.protocol === "https:") &&
        (c.expires == null ||
          c.expires === -1 ||
          c.expires > Date.now() / 1000) &&
        (u.pathname === cookiePath ||
          u.pathname.startsWith(
            cookiePath.endsWith("/") ? cookiePath : cookiePath + "/",
          )) &&
        /^[^\r\n;=]+$/.test(c.name) &&
        /^[^\r\n;]*$/.test(c.value)
      );
    })
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
}

const referers={
 'https://www.douyin.com/':['douyin.com','iesdouyin.com','douyinvod.com','douyinpic.com','byteimg.com','pstatp.com','ibytedtos.com','bytetos.com','zjcdn.com'],
 'https://www.xiaohongshu.com/':['xiaohongshu.com','xhscdn.com'],
};
function mediaHeaders(input,target,initialHost){
 const result={};let referer;
 for(const [name,value] of Object.entries(input??{})){
  if(typeof value!=='string'||value.length>512||/[\u0000-\u001f\u007f]/.test(value))continue;
  if(name.toLowerCase()==='user-agent')result['user-agent']=value;
  if(name.toLowerCase()==='referer'&&Object.hasOwn(referers,value))referer=value;
 }
 if(referer&&target.protocol==='https:'&&(target.hostname===initialHost||referers[referer].some(host=>target.hostname===host||target.hostname.endsWith('.'+host))))result.referer=referer;
 return result;
}

export function mediaMagic(bytes, kind) {
  if (kind === "image")
    return (
      bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) ||
      (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) ||
      ["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6)) ||
      (bytes.toString("ascii", 0, 4) === "RIFF" &&
        bytes.toString("ascii", 8, 12) === "WEBP") ||
      bytes.toString("ascii", 4, 8) === "ftyp"
    );
  return (
    bytes.toString("ascii", 4, 8) === "ftyp" ||
    bytes.subarray(0, 4).equals(Buffer.from("1a45dfa3", "hex"))
  );
}

// Some note images are negotiated as WebP despite a .jpg path. Use the
// verified bytes for the final name, including when linking a prior receipt.
function imageAsset(item,asset,prefix) {
  if(!['xiaohongshu','kuaishou'].includes(item.platform)||asset.kind!=='image'||!prefix)return asset;
  const type=prefix.toString('latin1',0,12);
  let extension;
  if(type.startsWith('RIFF')&&type.slice(8)==='WEBP')extension='webp';
  else if(prefix.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))extension='png';
  else if(/^GIF8[79]a/.test(type))extension='gif';
  else if(prefix[0]===255&&prefix[1]===216&&prefix[2]===255)
    extension=/^jpe?g$/i.test(asset.extension??'')?asset.extension:'jpg';
  return extension&&extension!==asset.extension?{...asset,extension}:asset;
}

async function existingHash(filePath, signal, firstBytes) {
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of createReadStream(filePath, { signal })) {
    if(firstBytes&&bytes<firstBytes.length)chunk.copy(firstBytes,bytes,0,firstBytes.length-bytes);
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { bytes, sha256: hash.digest("hex") };
}

export async function tryReuseAsset({root,category='',folder='',item,asset,signal,link=fsLink}){
  signal?.throwIfAborted();
  const source=asset.reuseFrom;
  if(typeof source!=='string'||!path.isAbsolute(source)||source.startsWith('\\\\'))return null;
  const relative=path.relative(path.resolve(root),path.resolve(source));
  if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative)||relative.includes(':'))return null;
  try{await rejectLinks(source);if(!(await lstat(source)).isFile())return null;}
  catch(error){if(['ENOENT','ENOTDIR'].includes(error.code)||error.message==='unsafe_link')return null;throw error;}
  if(!/^[a-f0-9]{64}$/i.test(asset.reuseSha256??'')||!Number.isSafeInteger(asset.reuseBytes)||asset.reuseBytes<=0)throw new Error('reuse_changed');
  const verified=async (file,failure='reuse_changed',prefix)=>{
    await rejectLinks(file);const saved=await existingHash(file,signal,prefix);signal?.throwIfAborted();
    if(saved.bytes!==asset.reuseBytes||saved.sha256!==asset.reuseSha256.toLowerCase())throw new Error(failure);
    return saved;
  };
  const prefix=item.platform==='kuaishou'||(item.platform==='xiaohongshu'&&asset.kind==='image')?Buffer.alloc(12):null;
  const saved=await verified(source,'reuse_changed',prefix);
  if(item.platform==='kuaishou'){
    if(!mediaMagic(prefix,asset.kind))throw new Error('invalid_media');
    await checkKuaishouFile(source,asset,prefix,saved.bytes,signal);
  }
  const target=path.resolve(root,relativeMediaPath(item,imageAsset(item,asset,prefix),{category,folder,root}));
  await safeDirectory(path.dirname(target));await rejectLinks(target);signal?.throwIfAborted();
  const receipt=async(filePath,status,failure)=>({contentKey:contentKey(item),mediaIndex:asset.index,filePath,...await verified(filePath,failure),status});
  if(path.resolve(source).toLowerCase()===target.toLowerCase()||path.parse(source).root.toLowerCase()!==path.parse(target).root.toLowerCase())return receipt(source,'skipped');
  try{await link(source,target);}catch(error){
    signal?.throwIfAborted();
    if(error.code==='EEXIST')return receipt(target,'skipped','file_conflict');
    return receipt(source,'skipped');
  }
  return receipt(target,'completed');
}

export const IDLE_TIMEOUT_MS=30000;
export const RETRY_DELAY_MS=2000;
// Used only while another CDN line is left: a transfer that runs under 256 KiB/s for a 12 s stretch and would
// need more than another minute at that pace gives way to the next line. A small file on a slow line just finishes.
// While another line is left, 12 s without data also ends this line, and it is not retried.
export const SLOW_LINE={afterMs:12000,bytesPerSecond:256*1024,remainingMs:60000,idleMs:12000};
// Neither the worker nor the bridge assembles byte ranges. Only accept a
// single response that can represent the entire file, then verify its bytes.
function wholeFileLength(response){
  const range=response.headers.get('content-range');
  const length=response.headers.get('content-length');
  const size=length==null?null:Number(length);
  if(length!=null&&(!/^\d+$/.test(length)||!Number.isSafeInteger(size)))throw new Error('size_mismatch');
  if(response.status===200&&range==null)return size;
  const match=response.status===206&&/^bytes\s+0-(\d+)\/(\d+)$/i.exec(range??'');
  if(!match)throw new Error('size_mismatch');
  const total=Number(match[2]);
  if(!Number.isSafeInteger(total)||total<=0||Number(match[1])!==total-1||
      (size!=null&&size!==total))throw new Error('size_mismatch');
  return total;
}
export async function downloadAsset(input){
 for(let retry=0;;retry++){
  input.signal?.throwIfAborted();
  try{return await downloadAttempt({...input,attempt:(input.attempt??1)+retry});}
  catch(error){const serverError=error.httpStatus>=500&&error.httpStatus<=599;if(input.signal?.aborted||error.message==='unexpected_html'||(!serverError&&error.message!=='idle_timeout')||retry>=1||input.slowGuard)throw error;if(serverError)await (input.retryDelay??((ms,signal)=>delay(ms,undefined,{signal})))(RETRY_DELAY_MS,input.signal);}
 }
}
async function downloadAttempt({
  root,
  category = '', folder = '',
  dataRoot,
  item,
  asset,
  cookies = [],
  fetchImpl = fetch, openFile = open, link = fsLink, allowedUrl,
  signal,
  onProgress = async () => {},
  requestHeaders,diagnostics,attempt=1,idleTimeoutMs=IDLE_TIMEOUT_MS,slowGuard,
}) {
  signal?.throwIfAborted();
  const reused=await tryReuseAsset({root,category,folder,item,asset,signal,link});
  if(reused)return reused;
  await preflight({downloadRoot:root,dataRoot},[asset]);
  const checkSpace=rollingSpace(root);
  let filePath = path.resolve(root, relativeMediaPath(item, asset, {category,folder,root}));
  const relative = path.relative(path.resolve(root), filePath);
  if (relative.startsWith("..") || path.isAbsolute(relative))
    throw new Error("unsafe_path");
  await safeDirectory(path.dirname(filePath));
  await rejectLinks(filePath);
  const part = filePath + "." + randomUUID() + ".part";
  let handle, response, owned, created = false,currentHost;
  if(Number.isFinite(slowGuard?.idleMs)&&slowGuard.idleMs>0)idleTimeoutMs=Math.min(idleTimeoutMs,slowGuard.idleMs);
  if(!Number.isFinite(idleTimeoutMs)||idleTimeoutMs<=0)throw new Error('invalid_idle_timeout');
  const idleAbort=new AbortController(),networkSignal=signal?AbortSignal.any([signal,idleAbort.signal]):idleAbort.signal;
  const waitForData=async work=>{let timer;try{return await Promise.race([work(),new Promise((_,reject)=>{timer=setTimeout(()=>{const error=new Error('idle_timeout');idleAbort.abort(error);reject(error);},idleTimeoutMs);})]);}finally{clearTimeout(timer);}};
  try {
    let next = asset.url;const initialHost=new URL(next).hostname;
    for (let redirects = 0; ; redirects++) {
      const u = new URL(next);
      currentHost=u.hostname;
      if (!["http:", "https:"].includes(u.protocol) || u.username || u.password)
        throw new Error("invalid_media_url");
      const cookie = cookieHeader(cookies, u);
      const headers=mediaHeaders(requestHeaders,u,initialHost);if(cookie)headers.cookie=cookie;
      if(allowedUrl&&!allowedUrl(u.href))throw new Error('invalid_media_host');
      response = await waitForData(()=>fetchImpl(u, {
        signal:networkSignal,
        redirect: "manual",
        headers,
      }));
      diagnostics?.add({host:u.hostname,status:response.status,attempt});
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        if (redirects >= 5 || !response.headers.get("location"))
          throw new Error("invalid_redirect");
        next = new URL(response.headers.get("location"), u).href;
        continue;
      }
      break;
    }
    const contentType=(response.headers.get("content-type")??"").toLowerCase();
    // Authentication and rate-limit statuses take precedence over their HTML bodies.
    // An HTML page cannot be resolved by retrying another CDN for the same file.
    if(![401,429].includes(response.status)&&contentType.includes('html'))
      throw Object.assign(new Error('unexpected_html'),{httpStatus:response.status});
    if (!response.ok) {
      const error = new Error("http_error");
      error.httpStatus = response.status;
      throw error;
    }
    const sizeHeader=wholeFileLength(response);
    if(Number.isSafeInteger(sizeHeader)&&sizeHeader>0)await requireSpace(root,sizeHeader);
    if (contentType.includes("json"))
      throw new Error("not_media");
    if(dataRoot) owned=await registerOwnedTemp(dataRoot,root,part,'part');
    handle = await openFile(part, "wx", 0o600);
    created=true;
    await owned?.claim();
    const hash = createHash("sha256");
    let bytes = 0,
      first = Buffer.alloc(0),
      lastProgress = 0;
    // Measured over successive windows, not since the start: some lines send a fast burst and then crawl.
    const total=Number.isSafeInteger(sizeHeader)&&sizeHeader>0?sizeHeader:Infinity;let windowAt=Date.now(),windowBytes=0;
    const tooSlow=()=>{if(!slowGuard)return false;const now=Date.now();if(now-windowAt<slowGuard.afterMs)return false;const rate=(bytes-windowBytes)*1000/(now-windowAt);windowAt=now;windowBytes=bytes;return rate<slowGuard.bytesPerSecond&&(total-bytes)*1000/Math.max(rate,1)>slowGuard.remainingMs;};
    const iterator=response.body[Symbol.asyncIterator]();
    try{for (;;) {
      const next=await waitForData(()=>iterator.next());if(next.done)break;const chunk=next.value;
      signal?.throwIfAborted();
      if (first.length < 64) {
        first = Buffer.concat([
          first,
          Buffer.from(chunk).subarray(0, 64 - first.length),
        ]);
        if(/^\s*(?:<!doctype\s+html|<html)(?:[\s>]|$)/i.test(first.toString('utf8')))
          throw new Error('unexpected_html');
      }
      await checkSpace(chunk.length);
      await handle.writeFile(chunk);
      hash.update(chunk);
      bytes += chunk.length;
      if(tooSlow())throw new Error('slow_transfer');
      if (Date.now() - lastProgress > 500) {
        lastProgress = Date.now();
        await onProgress(bytes);
      }
    }
    }finally{await iterator.return?.().catch(()=>{});}
    if (!bytes || !mediaMagic(first, asset.kind))
      throw new Error("invalid_media");
    if (
      (asset.expectedBytes != null && bytes !== asset.expectedBytes) ||
      (sizeHeader!=null && bytes!==sizeHeader)
    )
      throw new Error("size_mismatch");
    await handle.sync();
    await handle.close();
    handle = null;
    signal?.throwIfAborted();
    if(item.platform==='kuaishou')await checkKuaishouFile(part,asset,first,bytes,signal);
    const actual=imageAsset(item,asset,first);
    if(actual!==asset){
      const target=path.resolve(root,relativeMediaPath(item,actual,{category,folder,root}));
      const rel=path.relative(path.resolve(root),target);
      if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw new Error('unsafe_path');
      await safeDirectory(path.dirname(target));
      filePath=target;
    }
    await rejectLinks(filePath);
    const sha256 = hash.digest("hex");
    let status = "completed";
    try {
      // A same-volume hard link publishes the fully synced file without replacing
      // an existing name. Filesystems without hard links fail safely.
      await link(part, filePath);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      await rejectLinks(filePath);
      const existing = await existingHash(filePath, signal);
      if (existing.bytes !== bytes || existing.sha256 !== sha256)
        throw new Error("file_conflict");
      status = "skipped";
    }
    await onProgress(bytes);
    return {
      contentKey: contentKey(item),
      mediaIndex: asset.index,
      filePath,
      bytes,
      sha256,
      status,
    };
  } catch(error){if(!signal?.aborted&&error.message==='idle_timeout')diagnostics?.add({host:currentHost,status:'idle_timeout',attempt});throw error;
  } finally {
    await response?.body?.cancel().catch(() => {});
    await handle?.close();
    if(owned) {if(created)await owned.clean();else await owned.abandon();}
    else if(created) await rm(part, { force: true });
  }
}
