// Douyin serves friend-only and follower-only videos from a host that answers only the viewer's own logged-in
// session. The Edge userscript fetches such a video there and uploads it to the manager, which holds it under
// <dataRoot>/private/bridge-media/<work>-<first 16 hex of SHA-256(url)>.media (see BridgeMediaStage.cs).
// The download step then reads that file through the normal path: same naming, hashing and receipts.
import path from 'node:path';
import {createHash} from 'node:crypto';
import {lstat,rm} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {Readable} from 'node:stream';

export const RESTRICTED_HOSTS=['video-web-cn.douyin.com'];
const href=url=>{try{return new URL(url).href;}catch{return null;}};
export function isRestricted(url){try{return RESTRICTED_HOSTS.includes(new URL(url).hostname);}catch{return false;}}
export function urlHash(url){const value=href(url);if(!value)throw new Error('invalid_media_url');return createHash('sha256').update(value).digest('hex');}
export function stagedPath(dataRoot,work,url){
 if(typeof dataRoot!=='string'||!dataRoot||!/^\d{1,32}$/.test(String(work??'')))return null;
 return path.join(path.resolve(dataRoot),'private','bridge-media',`${work}-${urlHash(url).slice(0,16)}.media`);
}
export async function findStaged(dataRoot,work,url){
 const file=stagedPath(dataRoot,work,url);if(!file)return null;
 try{const info=await lstat(file);return info.isFile()&&info.size>0?{file,size:info.size,url:href(url)}:null;}
 catch(error){if(['ENOENT','ENOTDIR'].includes(error.code))return null;throw error;}
}
// A fetch stand-in that answers the staged URL from disk and passes anything else to the network.
export function stagedFetch(staged,fallback=fetch){
 return async(target,init)=>{
  if(staged&&String(target)===staged.url)return new Response(Readable.toWeb(createReadStream(staged.file,{signal:init?.signal})),{status:200,headers:{'content-type':'video/mp4','content-length':String(staged.size)}});
  return fallback(target,init);
 };
}
export async function removeStaged(staged){if(staged)await rm(staged.file,{force:true});}
