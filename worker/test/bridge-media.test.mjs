import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,readFile,writeFile,mkdir,rm,access} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {createHash} from 'node:crypto';
import {browserAdapter} from '../src/shared/browser-adapter.mjs';import {downloadAsset} from '../src/shared/download.mjs';
import {isRestricted,stagedPath,urlHash,findStaged} from '../src/shared/bridge-media.mjs';

// Friend-only and follower-only Douyin videos come from a host that only the viewer's own session may use.
const restrictedUrl='https://video-web-cn.douyin.com/synthetic/abc/video/tos/cn/x/?a=6383&br=1';
const work=(id,url,kind='video',extension='mp4')=>({platform:'douyin',contentId:id,key:'douyin:'+id,sourceUrl:'https://www.douyin.com/video/'+id,mediaResolved:true,selected:true,media:[{index:1,kind,url,extension}]});
const tempDir=async(t,name)=>{const dir=await mkdtemp(path.join(os.tmpdir(),name));t.after(()=>rm(dir,{recursive:true,force:true}));return dir;};
const exists=file=>access(file).then(()=>true,()=>false);

test('restricted host, URL hash and holding-area name match the manager side',()=>{
 assert.equal(isRestricted(restrictedUrl),true);assert.equal(isRestricted('https://v1.zjcdn.com/a.mp4'),false);assert.equal(isRestricted('not a url'),false);
 assert.equal(urlHash(restrictedUrl),createHash('sha256').update(new URL(restrictedUrl).href).digest('hex'));
 const file=stagedPath('D:/synthetic-data','7164034007754198307',restrictedUrl);
 assert.equal(file,path.join(path.resolve('D:/synthetic-data'),'private','bridge-media','7164034007754198307-'+urlHash(restrictedUrl).slice(0,16)+'.media'));
 assert.equal(stagedPath('D:/synthetic-data','../1',restrictedUrl),null);assert.equal(stagedPath('','1',restrictedUrl),null);
});

test('a held friend-only video downloads through the normal path without the network, then leaves the holding area',async t=>{
 const root=await tempDir(t,'umh-held-root-'),dataRoot=await tempDir(t,'umh-held-data-'),mp4=await readFile(new URL('./fixtures/synthetic-grid.mp4',import.meta.url));
 const item=work('7164034007754198307',restrictedUrl),held=stagedPath(dataRoot,item.contentId,restrictedUrl);await mkdir(path.dirname(held),{recursive:true});await writeFile(held,mp4);
 let opens=0;const receipts=[];const adapter=browserAdapter('douyin',{open:async()=>{opens++;throw new Error('browser must stay closed');},download:input=>downloadAsset({...input,fetchImpl:input.fetchImpl??(async()=>{throw new Error('network must not be used');})})});
 const result=await adapter.download({request:{source:{platform:'douyin',kind:'bridge',url:'https://www.douyin.com/user/self'},items:[item],paths:{downloadRoot:root,dataRoot}},signal:new AbortController().signal,emit:async(type,p)=>{if(type==='receipt')receipts.push(p.receipt);}});
 assert.equal(result.status,'completed');assert.equal(opens,0);assert.equal(receipts.length,1);assert.equal(receipts[0].status,'completed');
 assert.deepEqual(await readFile(receipts[0].filePath),mp4);assert.equal(await exists(held),false);
});

test('a friend-only video not yet handed over is skipped while the other works still download',async()=>{
 const calls=[];const adapter=browserAdapter('douyin',{open:async()=>{throw new Error('browser must stay closed');},download:async input=>{calls.push(input.asset.url);return {status:'completed',contentKey:input.item.key,mediaIndex:input.asset.index,filePath:'synthetic-saved',bytes:1};}});
 const events=[];const result=await adapter.download({request:{source:{platform:'douyin',kind:'bridge',url:'https://www.douyin.com/user/self'},items:[work('7164034007754198307',restrictedUrl),work('123456789','https://p3.douyinpic.com/synthetic.png','image','png')],paths:{downloadRoot:'G:/synthetic',dataRoot:path.join(os.tmpdir(),'umh-no-held-'+Date.now())}},signal:new AbortController().signal,emit:async(type,p)=>events.push({type,...p})});
 assert.deepEqual(calls,['https://p3.douyinpic.com/synthetic.png']);assert.equal(result.status,'needs_action');assert.equal(result.reasonCode,'bridge_restricted_media');assert.equal(result.skippedCount,1);
 assert.equal(events.filter(e=>e.type==='receipt').length,1);
});

test('a restricted work with no held copy never reaches the network',async()=>{
 const adapter=browserAdapter('douyin',{open:async()=>{throw new Error('browser must stay closed');},download:async input=>{if(isRestricted(input.asset.url))throw Object.assign(new Error('synthetic'),{httpStatus:403});return {status:'completed',contentKey:input.item.key,mediaIndex:1,filePath:'x',bytes:1};}});
 // findStaged sees no file, so the restricted work is skipped before any request; the plain work completes.
 const result=await adapter.download({request:{source:{platform:'douyin',kind:'bridge'},items:[work('123456789','https://v1.zjcdn.com/a.mp4'),work('7164034007754198307',restrictedUrl)],paths:{downloadRoot:'G:/synthetic'}},signal:new AbortController().signal,emit:async()=>{}});
 assert.equal(result.reasonCode,'bridge_restricted_media');
 assert.equal(await findStaged(undefined,'1',restrictedUrl),null);
});
