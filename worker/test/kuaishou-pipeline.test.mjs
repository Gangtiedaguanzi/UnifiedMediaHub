import './fixtures/offline-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { lstat, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adapters } from '../src/adapters/index.mjs';
import { downloadAsset } from '../src/shared/download.mjs';
import { safeDirectory, rejectLinks } from '../src/shared/paths.mjs';
import { eventWriter, validateRequest } from '../src/shared/protocol.mjs';

const source = {platform:'kuaishou',kind:'single',url:'https://www.kuaishou.com/photo/Synthetic'};
const clips = ['https://cdn.kwaicdn.com/one.mp4?sig=temporary', 'https://cdn.kwimgs.com/two.png'];
const redirected = 'https://cdn.yximgs.com/one.mp4';
const signature = Buffer.from('000000186674797069736f6d0000020069736f6d6d703432','hex');
const video = await readFile(new URL('./fixtures/synthetic-grid.mp4',import.meta.url));
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const digest = data => createHash('sha256').update(data).digest('hex');

async function isolatedRoot(t) {
  const base = path.resolve(fileURLToPath(new URL('../../.cache/tmp/',import.meta.url)));
  await safeDirectory(base);
  const root = await mkdtemp(path.join(base,'ks-pipeline-'));
  t.after(async()=>{
    await rejectLinks(root);
    assert.equal(path.dirname(await realpath(root)),await realpath(base));
    assert.match(path.basename(root),/^ks-pipeline-[A-Za-z0-9]{6}$/);
    await rm(root,{recursive:true,maxRetries:2});
    await assert.rejects(lstat(root),{code:'ENOENT'});
  });
  return root;
}

// Only the browser and remote responses are synthetic. The page reader runs on
// this in-memory document, without constructing a Playwright browser or session.
function syntheticBrowser(denied) {
  const guard = new EventEmitter();
  guard.send=async method=>method==='Page.getFrameTree'?{frameTree:{frame:{id:'synthetic'}}}:undefined;
  const anchors=clips.map((href,i)=>({
    href,innerText:'下载原文件',checkVisibility:()=>true,hasAttribute:()=>false,
    closest(selector){return selector.includes('data-photo-id')?this:null;},
    getAttribute(name){return ({'data-photo-id':'Synthetic','data-media-index':String(i+1),'data-media-count':String(clips.length)})[name]??null;}
  }));
  const document={URL:source.url,title:'合成图集',body:{innerText:denied?'作者已禁止下载':''},
    querySelector:()=>null,querySelectorAll:selector=>selector==='a[href]'?anchors:[]};
  const page={
    context:()=>browser,url:()=>source.url,
    async goto(url){
      for (const callback of guard.listeners('Fetch.requestPaused'))
        await callback({frameId:'synthetic',requestId:'1',request:{method:'GET',url}});
      return {status:()=>200};
    },
    evaluate:async (fn,id)=>fn(id,document)
  };
  const browser={newPage:async()=>page,newCDPSession:async()=>guard,close:async()=>guard.removeAllListeners()};
  return browser;
}

test('Kuaishou rejects signature-only, clipped and wrong-kind bodies before publishing any file',async t=>{
  const root=await isolatedRoot(t);
  const input={root,signal:new AbortController().signal,item:{platform:'kuaishou',contentId:'Synthetic',sourceUrl:source.url}};
  const token=Buffer.from(video);
  const pos=token.indexOf('vide');
  assert.ok(pos>0);
  token.write('soun',pos,'ascii');
  for(const [body,kind,extension] of [[signature,'video','mp4'],[video.subarray(0,video.length-64),'video','mp4'],
    [video,'image','jpg'],[token,'video','mp4'],[video.subarray(0,32),'video','mp4']]){
    const asset={index:1,kind,extension,url:clips[0]};
    await assert.rejects(downloadAsset({...input,asset,fetchImpl:async()=>new Response(body)}),/invalid_media/);
  }
  assert.ok(!(await readdir(root,{recursive:true})).some(name=>/\.(?:jpg|mp4|part)$/.test(name)));
});

test('a truncated PNG or WebP with no content length cannot pass as a saved still',async t=>{
  const root=await isolatedRoot(t);
  const item={platform:'kuaishou',contentId:'Synthetic',sourceUrl:source.url};
  const asset={index:1,kind:'image',extension:'jpg',url:clips[1]};
  const fetch=body=>downloadAsset({root,item,asset,signal:new AbortController().signal,fetchImpl:async()=>new Response(body)});
  for(const body of [image.subarray(0,image.length-12),Buffer.from('52494646400000005745425056503820','hex')])
    await assert.rejects(fetch(body),/invalid_media/);
  const receipt=await fetch(image);
  assert.equal(receipt.status,'completed');
  assert.equal(path.extname(receipt.filePath),'.png');
  assert.deepEqual(await readFile(receipt.filePath),image);
});
test('matching length and hash cannot turn an old file header into a reusable video',async t=>{
  const root=await isolatedRoot(t),reuseFrom=path.join(root,'old.mp4');
  await writeFile(reuseFrom,signature);
  const item={platform:'kuaishou',contentId:'Synthetic',sourceUrl:source.url};
  const asset={index:1,kind:'video',extension:'mp4',url:clips[0],reuseFrom,reuseSha256:digest(signature),reuseBytes:signature.length};
  let requests=0;
  await assert.rejects(downloadAsset({root,item,asset,signal:new AbortController().signal,fetchImpl:async()=>{requests++;throw Error('unexpected')}}),/invalid_media/);
  assert.equal(requests,0);
  assert.deepEqual(await readFile(reuseFrom),signature);
});

test('Kuaishou public worker pipeline verifies files, retries only the missing index and rechecks permission before reuse',async t=>{
  const root=await isolatedRoot(t);
  const paths={dataRoot:path.join(root,'state'),downloadRoot:path.join(root,'out'),
    browserExecutable:path.join(root,'unused-browser'),engineRoot:path.join(root,'unused-engine')};
  const journal=path.join(paths.dataRoot,'private','owned-temps');
  const blocked=t.mock.method(globalThis,'fetch',async()=>{throw new Error('unexpected_live_fetch');});
  const fetches=[],transfers=[];
  let mode='truncated';
  async function fetchImpl(url,options) {
    fetches.push(url.href);
    assert.equal(options.redirect,'manual');
    assert.equal(options.headers.cookie,undefined);
    if(url.href===clips[0])return new Response(null,{status:302,headers:{
      location:mode==='escape'?'https://outside.invalid/one.mp4':redirected}});
    const bytes=url.href===redirected?video:image;
    return new Response(bytes,{headers:{'content-type':url.href===redirected?'video/mp4':'image/png',
      'content-length':String(bytes.length+(mode==='truncated' && url.href===clips[1]?1:0))}});
  }
  const adapter=adapters.kuaishou.kuaishouAdapter({
    open:async()=>syntheticBrowser(mode==='denied'),
    transfer:input=>{transfers.push(input.asset.index);return downloadAsset({...input,fetchImpl});}
  });
  async function run(item,category='first') {
    const operation=item?'download':'scan';
    const request=validateRequest({version:1,requestId:'synthetic',operation,source,
      paths:{...paths,category},items:item?[item]:[]});
    const events=[];
    const emit=eventWriter({write(line){events.push(JSON.parse(line));return true;}},request.requestId);
    const result=await adapter[operation]({request,paths:request.paths,signal:new AbortController().signal,emit});
    assert.doesNotMatch(JSON.stringify(events),/sig=temporary|reuseFrom/);
    return {result,item:events.find(e=>e.type==='item')?.item,
      receipts:events.filter(e=>e.type==='receipt').map(e=>e.receipt)};
  }
  async function verify(receipt,index,bytes) {
    assert.equal(receipt.contentKey,'kuaishou:Synthetic');
    assert.equal(receipt.mediaIndex,index);
    assert.equal(receipt.bytes,bytes.length);
    assert.equal(receipt.sha256,digest(bytes));
    assert.ok(receipt.filePath.startsWith(paths.downloadRoot+path.sep));
    assert.deepEqual(await readFile(receipt.filePath),bytes);
  }

  const scan=await run();
  assert.equal(scan.result.completeness,'complete');
  assert.deepEqual(scan.item.media.map(m=>[m.index,m.kind,m.url]),[[1,'video',null],[2,'image',null]]);
  const first=await run(scan.item);
  assert.equal(first.result.status,'failed');
  assert.deepEqual(first.receipts.map(r=>[r.mediaIndex,r.status]),[[1,'completed'],[2,'failed']]);
  assert.equal(first.receipts[1].errorCode,'transfer_failed');
  const saved=first.receipts[0], folder=path.dirname(saved.filePath);
  await verify(saved,1,video);
  assert.deepEqual(await readdir(folder),['01.mp4']);
  assert.deepEqual(await readdir(journal),[]);
  assert.deepEqual(fetches,[clips[0],redirected,clips[1]]);

  // Simulate the host sending the remaining validated mask on resume.
  mode='ok';
  const retry=await run({...scan.item,media:[scan.item.media[1]]});
  assert.equal(retry.result.status,'completed');
  assert.deepEqual(retry.receipts.map(r=>[r.mediaIndex,r.status]),[[2,'completed']]);
  await verify(retry.receipts[0],2,image);
  await verify(saved,1,video);
  assert.deepEqual((await readdir(folder)).sort(),['01.mp4','02.png']);
  assert.deepEqual(fetches,[clips[0],redirected,clips[1],clips[1]]);

  const reuse={...scan.item,media:[{...scan.item.media[0],reuseFrom:saved.filePath,
    reuseBytes:saved.bytes,reuseSha256:saved.sha256}]};
  mode='denied';
  const refused=await run(reuse,'other');
  assert.equal(refused.result.reasonCode,'save_forbidden');
  assert.deepEqual(refused.receipts,[]);
  assert.deepEqual(transfers,[1,2,2]);
  await assert.rejects(lstat(path.join(paths.downloadRoot,'other')),{code:'ENOENT'});

  mode='ok';
  const invalidProof=await run({...reuse,media:[{...reuse.media[0],reuseSha256:'0'.repeat(64)}]},'other');
  assert.equal(invalidProof.result.status,'failed');
  assert.deepEqual(invalidProof.receipts.map(r=>[r.mediaIndex,r.status]),[[1,'failed']]);
  await assert.rejects(lstat(path.join(paths.downloadRoot,'other')),{code:'ENOENT'});
  await verify(saved,1,video);
  const copied=await run(reuse,'other');
  assert.equal(copied.result.status,'completed');
  assert.equal(copied.receipts.length,1);
  await verify(copied.receipts[0],1,video);
  assert.equal(copied.receipts[0].status,'completed');
  assert.ok(copied.receipts[0].filePath.startsWith(path.join(paths.downloadRoot,'other')+path.sep));
  assert.equal(fetches.length,4);

  mode='escape';
  const escape=await run({...scan.item,media:[scan.item.media[0]]},'blocked');
  assert.equal(escape.result.reasonCode,'save_permission_unknown');
  assert.deepEqual(escape.receipts,[]);
  assert.deepEqual(fetches,[clips[0],redirected,clips[1],clips[1],clips[0]]);
  assert.deepEqual(transfers,[1,2,2,1,1,1]);
  assert.deepEqual(await readdir(journal),[]);
  assert.ok(!(await readdir(root,{recursive:true})).some(name=>name.endsWith('.part')));
  assert.equal(blocked.mock.callCount(),0);
});
