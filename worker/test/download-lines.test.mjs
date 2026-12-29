import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import {mkdtemp,rm,readdir,readFile} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {downloadAsset} from '../src/shared/download.mjs';import {browserAdapter} from '../src/shared/browser-adapter.mjs';import {normalizeDouyin} from '../src/shared/normalizers.mjs';import {validateRequest} from '../src/shared/protocol.mjs';

// Douyin lists each video on two CDN lines; from some networks one of them crawls at a few KB/s.
const mp4=await readFile(new URL('./fixtures/synthetic-grid.mp4',import.meta.url));
async function fixture(t,serve){const root=await mkdtemp(path.join(os.tmpdir(),'umh-lines-'));const server=http.createServer(serve);await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true});});return {root,url:'http://127.0.0.1:'+server.address().port};}
// Sends the first bytes at once and the rest in ten slow pieces.
function trickle(res){res.writeHead(200,{'content-type':'video/mp4','content-length':mp4.length});res.write(mp4.subarray(0,64));const rest=mp4.subarray(64),step=Math.ceil(rest.length/10);let i=0;const timer=setInterval(()=>{if(res.destroyed){clearInterval(timer);return;}res.write(rest.subarray(i*step,(i+1)*step));if(++i>=10){clearInterval(timer);res.end();}},30);}
const video=(id,url,alternates)=>({platform:'douyin',contentId:id,key:'douyin:'+id,sourceUrl:'https://www.douyin.com/video/'+id,selected:true,mediaResolved:true,media:[{index:1,kind:'video',url,extension:'mp4',...(alternates?{alternates}:{})}]});
const quick={afterMs:50,bytesPerSecond:1e9,remainingMs:0};
function adapterFor(f,seen){return browserAdapter('douyin',{open:async()=>{throw new Error('browser must stay closed');},download:input=>{seen.push(new URL(input.asset.url).hostname);return downloadAsset({...input,...(input.slowGuard?{slowGuard:quick}:{}),fetchImpl:(u,options)=>fetch(f.url+new URL(u).pathname,options)});}});}
const run=(adapter,root,items,events)=>adapter.download({request:{source:{platform:'douyin',kind:'bridge'},items,paths:{downloadRoot:root}},signal:new AbortController().signal,emit:async(type,p)=>events.push({type,...p})});

test('the bridge normalizer keeps up to two other CDN lines of a video, without repeats',()=>{
 const raw={aweme_id:'7164034007754198307',desc:'x',video:{playAddr:[{src:'https://v26.zjcdn.com/a.mp4'},{src:'https://v3-dy-o.zjcdn.com/a.mp4'},{src:'https://v26.zjcdn.com/a.mp4'},{src:'https://v9.zjcdn.com/a.mp4'},{src:'https://v5.zjcdn.com/a.mp4'}]}};
 const media=normalizeDouyin(raw).media;assert.equal(media.length,1);assert.equal(media[0].url,'https://v26.zjcdn.com/a.mp4');assert.deepEqual(media[0].alternates,['https://v3-dy-o.zjcdn.com/a.mp4','https://v9.zjcdn.com/a.mp4']);
 const single=normalizeDouyin({aweme_id:'1',video:{playAddr:[{src:'https://v26.zjcdn.com/b.mp4'}]}}).media[0];assert.equal('alternates' in single,false);
 const photo=normalizeDouyin({aweme_id:'2',images:[{urlList:['https://p3.douyinpic.com/1.webp','https://p9.douyinpic.com/1.webp']}]}).media[0];assert.equal(photo.kind,'image');assert.equal('alternates' in photo,false);
});

test('download requests accept at most two http(s) alternates',()=>{
 const request=alternates=>({version:1,requestId:'r',operation:'download',source:{platform:'douyin',kind:'bridge',url:'https://www.douyin.com/user/self'},items:[video('1','https://v26.zjcdn.com/a.mp4',alternates)],paths:Object.fromEntries(['dataRoot','downloadRoot','browserExecutable','engineRoot'].map(k=>[k,os.tmpdir()]))});
 assert.doesNotThrow(()=>validateRequest(request(['https://v3-dy-o.zjcdn.com/a.mp4'])));
 for(const bad of ['https://x',['javascript:alert(1)'],['https://a','https://b','https://c'],[7]])assert.throws(()=>validateRequest(request(bad)),/invalid_media/);
});

test('a crawling line gives way to the next one, and later videos skip the slow line',{timeout:8000},async t=>{
 const hits={slow:0,fast:0};const f=await fixture(t,(req,res)=>{if(req.url.startsWith('/slow/')){hits.slow++;trickle(res);}else{hits.fast++;res.writeHead(200,{'content-type':'video/mp4','content-length':mp4.length});res.end(mp4);}});
 const seen=[],events=[];const result=await run(adapterFor(f,seen),f.root,[video('1','https://v26.zjcdn.com/slow/1.mp4',['https://v3-dy-o.zjcdn.com/fast/1.mp4']),video('2','https://v26.zjcdn.com/slow/2.mp4',['https://v3-dy-o.zjcdn.com/fast/2.mp4'])],events);
 assert.equal(result.status,'completed');assert.equal(hits.slow,1);assert.equal(hits.fast,2);assert.deepEqual(seen,['v26.zjcdn.com','v3-dy-o.zjcdn.com','v3-dy-o.zjcdn.com']);
 const receipts=events.filter(e=>e.type==='receipt').map(e=>e.receipt);assert.deepEqual(receipts.map(r=>r.status),['completed','completed']);assert.deepEqual(await readFile(receipts[0].filePath),mp4);
 assert.equal((await readdir(f.root,{recursive:true})).some(n=>n.endsWith('.part')),false);
});

test('a line that bursts and then crawls also gives way, judged on recent speed',{timeout:8000},async t=>{
 // 300 KB sent at once, then 50 bytes every 20 ms: the overall average stays high long after the line stalls.
 const body=Buffer.concat([mp4.subarray(0,32),Buffer.alloc(320_000-32,7)]);let slow=0;
 const f=await fixture(t,(req,res)=>{res.writeHead(200,{'content-type':'video/mp4','content-length':body.length});if(!req.url.startsWith('/burst/')){res.end(body);return;}slow++;res.write(body.subarray(0,300_000));let at=300_000;const timer=setInterval(()=>{if(res.destroyed||at>=body.length){clearInterval(timer);res.end();return;}res.write(body.subarray(at,at+=50));},20);});
 const seen=[],events=[];const adapter=browserAdapter('douyin',{open:async()=>{throw new Error('browser must stay closed');},download:input=>{seen.push(new URL(input.asset.url).hostname);return downloadAsset({...input,...(input.slowGuard?{slowGuard:{afterMs:150,bytesPerSecond:50_000,remainingMs:0}}:{}),fetchImpl:(u,options)=>fetch(f.url+new URL(u).pathname,options)});}});
 const started=Date.now();const result=await run(adapter,f.root,[video('1','https://v26.zjcdn.com/burst/1.mp4',['https://v3-dy-o.zjcdn.com/fast/1.mp4'])],events);
 assert.equal(result.status,'completed');assert.equal(slow,1);assert.deepEqual(seen,['v26.zjcdn.com','v3-dy-o.zjcdn.com']);assert.ok(Date.now()-started<2000);
 assert.deepEqual(await readFile(events.find(e=>e.type==='receipt').receipt.filePath),body);
});

test('a line that proved fast goes first for later videos, even ahead of an untried first line',{timeout:8000},async t=>{
 const body=Buffer.concat([mp4.subarray(0,32),Buffer.alloc(1_200_000,7)]);const hits={slow:0,fast:0};
 const f=await fixture(t,(req,res)=>{if(req.url.startsWith('/slow/')){hits.slow++;res.writeHead(200,{'content-type':'video/mp4','content-length':body.length});res.write(body.subarray(0,64));const timer=setInterval(()=>{if(res.destroyed){clearInterval(timer);return;}res.write(body.subarray(64,74));},30);return;}hits.fast++;res.writeHead(200,{'content-type':'video/mp4','content-length':body.length});res.end(body);});
 const seen=[],events=[];
 const result=await run(adapterFor(f,seen),f.root,[video('1','https://v26.zjcdn.com/slow/1.mp4',['https://v3-dy-o.zjcdn.com/fast/1.mp4']),video('2','https://v9.zjcdn.com/slow/2.mp4',['https://v3-dy-o.zjcdn.com/fast/2.mp4'])],events);
 assert.equal(result.status,'completed');assert.deepEqual(seen,['v26.zjcdn.com','v3-dy-o.zjcdn.com','v3-dy-o.zjcdn.com']);assert.equal(hits.slow,1);
});

test('with another line left, a silent line is left after the short wait and not retried',{timeout:8000},async t=>{
 const hits={silent:0,fast:0};const f=await fixture(t,(req,res)=>{if(req.url.startsWith('/silent/')){hits.silent++;res.writeHead(200,{'content-type':'video/mp4','content-length':mp4.length});res.write(mp4.subarray(0,64));return;}hits.fast++;res.writeHead(200,{'content-type':'video/mp4','content-length':mp4.length});res.end(mp4);});
 const seen=[],events=[];const adapter=browserAdapter('douyin',{open:async()=>{throw new Error('browser must stay closed');},download:input=>{seen.push(new URL(input.asset.url).hostname);return downloadAsset({...input,...(input.slowGuard?{slowGuard:{afterMs:60000,bytesPerSecond:1,remainingMs:1e9,idleMs:100}}:{}),fetchImpl:(u,options)=>fetch(f.url+new URL(u).pathname,options)});}});
 const result=await run(adapter,f.root,[video('1','https://v26.zjcdn.com/silent/1.mp4',['https://v3-dy-o.zjcdn.com/fast/1.mp4'])],events);
 assert.equal(result.status,'completed');assert.equal(hits.silent,1);assert.equal(hits.fast,1);
});

test('the last line is never cut short for being slow',{timeout:8000},async t=>{
 const f=await fixture(t,(_req,res)=>trickle(res));const seen=[],events=[];
 const result=await run(adapterFor(f,seen),f.root,[video('1','https://v26.zjcdn.com/slow/1.mp4')],events);
 assert.equal(result.status,'completed');assert.deepEqual(seen,['v26.zjcdn.com']);assert.deepEqual(await readFile(events.find(e=>e.type==='receipt').receipt.filePath),mp4);
});

test('a refused line hands over to the next one instead of stopping the list',{timeout:8000},async t=>{
 const f=await fixture(t,(req,res)=>{if(req.url.startsWith('/gone/')){res.writeHead(403);res.end();}else{res.writeHead(200,{'content-type':'video/mp4','content-length':mp4.length});res.end(mp4);}});
 const seen=[],events=[];const result=await run(adapterFor(f,seen),f.root,[video('1','https://v26.zjcdn.com/gone/1.mp4',['https://v3-dy-o.zjcdn.com/ok/1.mp4'])],events);
 assert.equal(result.status,'completed');assert.deepEqual(seen,['v26.zjcdn.com','v3-dy-o.zjcdn.com']);assert.equal(events.some(e=>e.type==='needs_action'),false);
});

test('when every line refuses, the list still asks for a fresh send from Edge',{timeout:8000},async t=>{
 const f=await fixture(t,(_req,res)=>{res.writeHead(403);res.end();});const seen=[],events=[];
 const result=await run(adapterFor(f,seen),f.root,[video('1','https://v26.zjcdn.com/gone/1.mp4',['https://v3-dy-o.zjcdn.com/gone/1.mp4'])],events);
 assert.equal(result.status,'needs_action');assert.equal(result.reasonCode,'bridge_refresh_required');assert.equal(seen.length,2);
});
