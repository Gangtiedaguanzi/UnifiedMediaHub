import './fixtures/offline-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

const api = await import('../src/adapters/kuaishou.mjs').catch(error => {
  if (error.code === 'ERR_MODULE_NOT_FOUND' && error.url?.endsWith('/adapters/kuaishou.mjs')) return {};
  throw error;
});
const detail = 'https://www.kuaishou.com/short-video/Photo_1';
const short = 'https://v.kuaishou.com/synthetic/';
const video = 'https://cdn.kwaicdn.com/file.mp4?temporary=secret';
const image = 'https://img.kwimgs.com/page.jpg';
const item = {
  platform:'kuaishou', key:'kuaishou:Photo_1', contentId:'Photo_1', sourceUrl:detail,
  mediaResolved:true, selected:true, media:[{index:1,kind:'video',url:'https://stale.invalid/x.mp4'}]
};

// Synthetic DOM. Exercise the page evaluator as well as the worker, without a browser or live requests.
function link(href=video, {id='Photo_1', workId, label='下载原文件', hidden=false, index, download=null, disabled=false}={}) {
  const attributes = {'data-photo-id':id,'data-work-id':workId, 'data-media-index':index==null?null:String(index),
    'aria-disabled':disabled?'true':null, download};
  return { href, innerText:label, getAttribute:name=>attributes[name]??null, hasAttribute:name=>attributes[name]!=null,
    checkVisibility:()=>!hidden, closest(selector){return selector.includes('data-photo-id') && id ? this : null;} };
}
function fixture({url=detail, hops=[url], links=[link()], text='', canonical, preview, status=200, transfer, snapshots, wait, redirectFrom, navError, interceptError, shortResponse, childFrame, title='合成作品'}={}) {
  assert.equal(typeof api.kuaishouAdapter,'function');
  const events=[], calls=[], allowed=[], rejected=[];
  let opens=0, closed=0, position='about:blank', reads=0;
  const guard = new EventEmitter();
  guard.send = async (command,params) => {
    if(command==='Page.getFrameTree')return {frameTree:{frame:{id:'main'}}};
    if(command==='Fetch.failRequest')rejected.push(params.requestId);
    if(command==='Fetch.continueRequest'){
      if(interceptError==='stalled')return new Promise(()=>{});
      if(interceptError)throw Error('PRIVATE_MESSAGE');
      allowed.push(params.requestId);
    }
  };
  guard.detach=async()=>{};
  const observers=new EventEmitter();
  const page={
    on:observers.on.bind(observers),off:observers.off.bind(observers),mainFrame:()=>1,
    url:()=>position, context:()=>browser,
    async goto(target){
      assert.equal(target,url);
      for(const route of hops){
        const event={frameId:'main',requestId:route,redirectedRequestId:route===url?undefined:redirectFrom,request:{url:route,method:'GET'}};
        for(const listener of guard.listeners('Fetch.requestPaused'))await listener(event);
        if(rejected.includes(route))throw new Error('blocked');
        position=route;
      }
      if(childFrame){
        for(const listener of guard.listeners('Fetch.requestPaused'))
          await listener({frameId:'sub',requestId:'sub-doc',request:{method:'GET',url:'https://fixture.invalid/'}});
      }
      if(shortResponse)observers.emit('response',{url:()=>url,status:()=>302,request:()=>({isNavigationRequest:()=>true,frame:()=>1})});
      if(navError)throw Object.assign(new Error('PRIVATE_MESSAGE '+mobile),{name:navError});
      return {status:()=>status};
    },
    async evaluate(fn,arg){
      const current=typeof snapshots==='function'?snapshots(reads,calls.length):
        snapshots?.[Math.min(reads,snapshots.length-1)]??{links,text};
      reads++;
      const markers=(current.markers??[]).map(attrs=>({getAttribute:name=>attrs[name]??null}));
      const doc={URL:position, readyState:current.readyState??'complete', title,body:{innerText:current.text??''},
        querySelectorAll:selector=>selector==='a[href]'?current.links??[]:selector.includes('data-photo-id')?markers:[],
        querySelector:selector=>selector.includes('canonical')&&canonical?{href:canonical}:
          selector.includes('og:image')&&preview?{content:preview}:null};
      return fn(arg,doc);
    }
  };
  const browser={newCDPSession:async()=>guard,newPage:async()=>page,pages:()=>[page],close:async()=>{closed++;}};
  const adapter=api.kuaishouAdapter({wait:wait??(async()=>{}),open:async()=>{opens++;return browser;},transfer:async input=>{
    calls.push(input);
    if(transfer)return transfer(input);
    return {status:'completed',contentKey:input.item.key,mediaIndex:input.asset.index};
  }});
  const paths={category:'合成',folder:'单条'};
  const ctx={signal:new AbortController().signal,paths,request:{paths,source:{platform:'kuaishou',kind:'single',url},items:[item]},
    emit:async(type,data)=>events.push({type,...data})};
  return {ctx,adapter,events,calls,allowed,rejected,opens:()=>opens,closed:()=>closed,reads:()=>reads};
}

test('Kuaishou short shares bind to one direct work and retain neither signed nor playback URLs',async()=>{
  assert.equal(typeof api.scan,'function');
  assert.equal(typeof api.download,'function');
  for(const url of [short,'https://www.kuaishou.com/f/Ab_c-9?shared=1']){
    const f=fixture({url,hops:[url,detail+'?token=test']});
    const result=await f.adapter.scan(f.ctx);
    assert.equal(result.completeness,'partial');
    assert.deepEqual(f.allowed,[url,detail+'?token=test']);
    const work=f.events.find(e=>e.type==='item').item;
    assert.equal(work.sourceUrl,detail);
    assert.equal(work.key,'kuaishou:Photo_1');
    assert.equal(work.mediaResolved,true);
    assert.deepEqual(work.media.map(a=>[a.index,a.kind]),[[1,'video']]);
    assert.doesNotMatch(JSON.stringify(f.events),/temporary|secret|token/);
    assert.equal(f.closed(),1);
  }
});

test('invalid Kuaishou routes never open a browser',async()=>{
  for(const url of ['http://www.kuaishou.com/photo/x',detail+'#x',detail+'/../x',detail+'/extra',
    'https://www.kuaishou.com:9443/photo/x','https://www.kuaishou.com/%70hoto/x',
    'https://www.kuaishou.com@evil.invalid/photo/x','https://www.kuaishou.com/photo//x',
    'https://v.kuaishou.com/synthetic/next','https://www.kuaishou.com/profile/x']){
    const f=fixture({url});
    assert.equal((await f.adapter.scan(f.ctx)).status,'needs_action');
    assert.equal(f.opens(),0);
  }
});

test('a cross-domain hop or swapped work is stopped before continuing, even if the final URL would match',async()=>{
  for(const target of ['https://www.kuaishou.com.evil.invalid/photo/Photo_1',detail+'2']){
    const f=fixture({hops:[detail,target,detail]});
    assert.equal((await f.adapter.download(f.ctx)).reasonCode,'source_changed');
    assert.deepEqual(f.rejected,[target]);
    assert.equal(f.calls.length,0);
    assert.equal(f.closed(),1);
  }
});

test('an accessible player, hidden link, disabled link, wrong work or unknown CDN cannot grant permission',async()=>{
  for(const links of [[],[link(video,{label:'播放'})],[link(video,{hidden:true})],
    [link(video,{disabled:true})],[link(video,{id:'other'})],[link(video,{id:null})],
    [link('https://cdn.kwaicdn.com.evil.invalid/video.mp4')]]){
    const f=fixture({links});
    assert.equal((await f.adapter.download(f.ctx)).status,'needs_action');
    assert.equal(f.calls.length,0);
    assert.ok(!f.events.some(e=>e.type==='item'||e.type==='receipt'));
  }
});

test('forbidden overrides a prior approval; unknown, login, withdrawn, unsupported and rate limits stay distinct',async()=>{
  for(const [options,reason] of [
    [{text:'作者已禁止下载'},'save_forbidden'],[{links:[]},'save_permission_unknown'],
    [{text:'请登录后查看'},'auth_required'],[{text:'作品已删除'},'work_unavailable'],
    [{links:[link('https://cdn.kwaicdn.com/a.m3u8')]},'media_unsupported'],
    [{status:429},'rate_limited'],[{status:404},'work_unavailable'],[{canonical:detail+'2'},'source_changed']]){
    const f=fixture(options);
    const result=await f.adapter.download(f.ctx);
    assert.equal(result.reasonCode,reason);
    assert.equal(result.status,'needs_action');
    assert.equal(f.events.find(e=>e.type==='needs_action')?.code,reason);
    assert.equal(f.calls.length,0);
    assert.equal(f.closed(),1);
  }
});

test('a fresh mixed gallery uses only the pending index, applies every-hop HTTPS checks and emits one receipt',async()=>{
  const url='https://www.kuaishou.com/photo/Photo_1/';
  const f=fixture({url,links:[link(image,{index:2}),link(video,{index:1})]});
  f.ctx.request.items=[{...item,media:[{index:2,kind:'image',url:video}]}];
  assert.equal((await f.adapter.download(f.ctx)).status,'completed');
  assert.equal(f.calls.length,1);
  const call=f.calls[0];
  assert.equal(call.asset.url,image);
  assert.equal(call.asset.index,2);
  assert.equal(call.category,'合成');
  assert.equal(call.folder,'单条');
  assert.ok(!call.cookies?.length);
  assert.equal(call.allowedUrl('https://assets.yximgs.com/b.png'),true);
  for(const target of ['https://127.0.0.1/x','http://cdn.kwimgs.com/x','https://a.kwimgs.com:4433/x',
    'https://user@'+'cdn.kwaicdn.com/b.jpg','https://@cdn.kwaicdn.com/b.jpg',
    'https://kwimgs.com.evil.invalid/x'])assert.equal(call.allowedUrl(target),false);
  assert.deepEqual(f.events.filter(e=>e.type==='receipt').map(e=>e.receipt.mediaIndex),[2]);
  assert.deepEqual(f.events.find(e=>e.type==='item').item.media.map(a=>a.index),[2]);
});

test('a missing gallery file or changed type cannot silently substitute another index',async()=>{
  const f=fixture({links:[link(image)]});
  await assert.rejects(f.adapter.download(f.ctx),/media_selection_changed/);
  assert.equal(f.calls.length,0);
  assert.equal(f.closed(),1);
});

test('a transfer denied by the origin stops without another attempt or a success receipt',async()=>{
  const f=fixture({transfer:async()=>{throw Object.assign(new Error('http_error'),{httpStatus:403});}});
  const result=await f.adapter.download(f.ctx);
  assert.equal(result.status,'needs_action');
  assert.equal(f.calls.length,1);
  assert.equal(f.closed(),1);
  assert.ok(!f.events.some(e=>e.type==='receipt'));
});

test('a gallery revoked after the first file keeps its one receipt and stops before the second transfer',async()=>{
  const links=[link(video,{index:1}),link(image,{index:2})];
  const f=fixture({snapshots:(_,saved)=>({links,text:saved?'作者未允许保存作品':''})});
  f.ctx.request.items=[{...item,mediaResolved:false,media:[]}];
  assert.equal((await f.adapter.download(f.ctx)).reasonCode,'save_forbidden');
  assert.deepEqual(f.calls.map(c=>c.asset.index),[1]);
  assert.deepEqual(f.events.filter(e=>e.type==='receipt').map(e=>e.receipt.mediaIndex),[1]);
  assert.equal(f.closed(),1);
});

test('incomplete, repeated or ambiguous gallery positions cannot be silently renumbered',async()=>{
  for(const links of [[link(video),link(image)],[link(video,{index:1}),link(image,{index:3})],
    [link(video,{index:1}),link(image,{index:1})],[link(video,{index:1}),link(video,{index:2})]]){
    const f=fixture({links});
    assert.equal((await f.adapter.scan(f.ctx)).reasonCode,'save_permission_unknown');
    assert.ok(!f.events.some(e=>e.type==='item'));
  }
});

test('a stale selection or a redirected short code cannot silently switch to a new work',async()=>{
  const f=fixture({url:short,hops:[short,detail+'2']});
  assert.equal((await f.adapter.download(f.ctx)).reasonCode,'source_changed');
  assert.deepEqual(f.allowed,[short]);
  assert.equal(f.calls.length,0);
  const other=fixture();
  other.ctx.request.items=[{...item,sourceUrl:detail+'2'}];
  assert.equal((await other.adapter.download(other.ctx)).reasonCode,'source_changed');
  assert.equal(other.opens(),0);
});

test('explicit native download and the photo route accept :443 without persisting query strings',async()=>{
  const url='https://www.kuaishou.com:443/photo/Photo_1/?shared=1';
  const f=fixture({url,links:[link('https://img.kwimgs.com/download?signature=temp',{label:'',download:'photo.jpg'})]});
  assert.equal((await f.adapter.scan(f.ctx)).completeness,'partial');
  const work=f.events.find(e=>e.type==='item').item;
  assert.equal(work.sourceUrl,'https://www.kuaishou.com/photo/Photo_1');
  assert.equal(work.media[0].kind,'image');
  assert.doesNotMatch(JSON.stringify(f.events),/signature|shared/);
});

test('login controls and a disabled download are not positive grants even with a download attribute',async()=>{
  for (const [label,reason] of [['登录后才可下载','auth_required'],['作者禁止下载','save_forbidden']]){
    const f=fixture({links:[link(video,{label,download:'file.mp4'})]});
    assert.equal((await f.adapter.download(f.ctx)).reasonCode,reason);
    assert.equal(f.calls.length,0);
  }
});

test('a single-share adapter rejects lists and does not start for an empty selection',async()=>{
  const f=fixture();
  f.ctx.request.items=[{...item,selected:false}];
  assert.equal((await f.adapter.download(f.ctx)).status,'completed');
  f.ctx.request.source.kind='profile';
  assert.equal((await f.adapter.scan(f.ctx)).reasonCode,'unsupported_source');
  assert.equal(f.opens(),0);
});

test('a conflicting work binding cannot be approved by the first matching ID',async()=>{
  const f=fixture({links:[link(video,{workId:'Other'})]});
  assert.equal((await f.adapter.download(f.ctx)).reasonCode,'source_changed');
  assert.equal(f.calls.length,0);
});

test('only a public trusted image preview is emitted, never a signed preview or the video file',async()=>{
  for (const [preview,expected] of [[image,image],[image+'?signed=key',null],['https://evil.invalid/a.jpg',null],
    ['https://cdn.kwimgs.com/video.mp4',null]]) {
    const f=fixture({preview});
    assert.equal((await f.adapter.scan(f.ctx)).status,'completed');
    assert.equal(f.events.find(e=>e.type==='item').item.thumbnailUrl,expected);
  }
});

test('genuine transfer verification failure leaves a failed receipt and no success for that file',async()=>{
  const f=fixture({transfer:async()=>{throw new Error('size_mismatch');}});
  assert.equal((await f.adapter.download(f.ctx)).status,'failed');
  assert.deepEqual(f.events.filter(e=>e.type==='receipt').map(e=>[e.receipt.mediaIndex,e.receipt.status]),[[1,'failed']]);
  assert.equal(f.closed(),1);
});

test('cancellation during transfer cannot publish a false success or leave the browser open',async()=>{
  const abort=new AbortController();
  const f=fixture({transfer:async()=>{abort.abort();return {mediaIndex:1,status:'completed'};}});
  f.ctx.signal=abort.signal;
  await assert.rejects(f.adapter.download(f.ctx),{name:'AbortError'});
  assert.equal(f.closed(),1);
  assert.ok(!f.events.some(e=>e.type==='receipt'));
});

test('late gallery controls reset stability before publishing the only scan event',async()=>{
  const first=link(video,{index:1}),both=[first,link(image,{index:2})];
  const waits=[];
  const f=fixture({wait:async ms=>{waits.push(ms);},
    snapshots:[{links:[]},{links:[first]},{links:[first]},{links:both}]});
  const result=await f.adapter.scan(f.ctx);
  assert.equal(result.completeness,'partial');
  const items=f.events.filter(e=>e.type==='item').map(e=>e.item);
  assert.deepEqual(items.map(item=>item.media.map(m=>m.index)),[[1,2]]);
  assert.ok(waits.length>=5 && waits.every(ms=>ms>0));
});

test('work-bound counts survive transient DOM removal and loading even after the first image stabilizes',async()=>{
  const one=[link(image,{index:1})];
  const full=[...one,link(video,{index:2})];
  const markers=[{'data-work-id':'Photo_1','data-media-count':'2','aria-busy':'true'}];
  const f=fixture({snapshots:[{links:one,markers},{links:one},{links:one},{links:one},{links:full}]});
  assert.equal((await f.adapter.scan(f.ctx)).completeness,'complete');
  assert.equal(f.events.find(e=>e.type==='item').item.media.length,2);
  const unrelated=fixture({snapshots:[{links:one,markers:[{'data-work-id':'Different','aria-busy':'true'}]}]});
  assert.equal((await unrelated.adapter.scan(unrelated.ctx)).completeness,'partial');
});

test('incomplete or persistently busy galleries and continuously changing links fail within a bounded window',async()=>{
  const one=[link(video,{index:1})];
  for (const snapshots of [
    [{links:one,markers:[{'data-photo-id':'Photo_1','data-media-total':'2'}]}],
    [{links:one,markers:[{'data-work-id':'Photo_1','aria-busy':'true'}]}],
    [{links:one,markers:[{'data-work-id':'Photo_1','data-loading':'1'}]}],
    [{links:[...one,link(image,{index:2})]},{links:one}],
    i=>({links:[link(video+'&rotation='+i)]})]){
    const f=fixture({snapshots});
    assert.equal((await f.adapter.download(f.ctx)).reasonCode,'save_permission_unknown');
    assert.ok(f.reads()>=2 && f.reads()<=10);
    assert.equal(f.calls.length,0);
    assert.ok(!f.events.some(e=>e.type==='item'||e.type==='receipt'));
  }
});

test('permission denial and rate limits interrupt stabilization immediately without polling again',async()=>{
  for (const [text,reason] of [['禁止保存','save_forbidden'],['请求过于频繁','rate_limited'],['请登录后查看','auth_required']]){
    const links=[link()];
    const f=fixture({snapshots:[{links},{links,text},{links}]});
    assert.equal((await f.adapter.scan(f.ctx)).reasonCode,reason);
    assert.equal(f.reads(),2);
    assert.equal(f.calls.length,0);
  }
});

test('aborting while the page settles closes the context without accepting partial media',async()=>{
  const controller=new AbortController();
  const f=fixture({wait:async()=>controller.abort()});
  f.ctx.signal=controller.signal;
  await assert.rejects(f.adapter.scan(f.ctx),{name:'AbortError'});
  assert.equal(f.closed(),1);
  assert.equal(f.events.length,0);
});

test('a link changed just before transfer must settle again and cannot outlive a subsequent denial',async()=>{
  const f=fixture({snapshots:[
    {links:[link()]},{links:[link()]},{links:[link()]},
    {links:[link(video+'&new=1')]},{links:[link()],text:'禁止下载'}
  ]});
  assert.equal((await f.adapter.download(f.ctx)).reasonCode,'save_forbidden');
  assert.equal(f.calls.length,0);
  assert.equal(f.reads(),5);
});

test('late additional files after the first receipt cannot be hidden by the pending mask',async()=>{
  const initial=[link(video,{index:1}),link(image,{index:2})];
  const extra=link('https://img.kwimgs.com/extra.jpg',{index:3});
  const f=fixture({snapshots:(_,saved)=>({links:saved?[...initial,extra]:initial})});
  f.ctx.request.items=[{...item,mediaResolved:false,media:[]}];
  await assert.rejects(f.adapter.download(f.ctx),/media_selection_changed/);
  assert.deepEqual(f.calls.map(c=>c.asset.index),[1]);
  assert.deepEqual(f.events.filter(e=>e.type==='receipt').map(e=>e.receipt.mediaIndex),[1]);
});

test('a stalled observation is bounded even if the injected wait never resolves',{timeout:8000},async()=>{
  const f=fixture({wait:()=>new Promise(()=>{})});
  assert.equal((await f.adapter.scan(f.ctx)).reasonCode,'save_permission_unknown');
  assert.equal(f.closed(),1);
  assert.equal(f.reads(),1);
  assert.ok(!f.events.some(e=>e.type==='item'));
});

test('stable controls without an explicit total are a usable but unproven inventory',async()=>{
  const f=fixture({links:[link(image,{index:1}),link(video,{index:2})]});
  const result=await f.adapter.scan(f.ctx);
  assert.equal(result.status,'completed');
  assert.equal(result.completeness,'partial');
  assert.equal(f.events.find(e=>e.type==='item').item.media.length,2);
});

test('a newly enlarged gallery cannot be declared done using the previous smaller mask',async()=>{
  const f=fixture({links:[link(video,{index:1}),link(image,{index:2})]});
  f.ctx.kuaishouLayout='v';
  const result=await f.adapter.download(f.ctx);
  assert.equal(result.reasonCode,'media_selection_changed');
  assert.equal(f.events.some(e=>e.type==='receipt'),false);
  assert.equal(f.calls.length,0);
});

const mobileId='SynthKwai123456';
const mobileOrigin='https://v.m.chenzhongtech.com';
const mobilePath=mobileOrigin+'/fw/photo/'+mobileId;
const mobile=mobilePath+'?photoId='+mobileId+'&shareEcho=SYNTH_PRIVATE';
const publicUrl='https://www.kuaishou.com/short-video/'+mobileId;
const mobileLinks=[link(video,{id:mobileId})];
test('mobile short-share redirect can save one permitted file and publishes only the public identity',async()=>{
  const make=()=>fixture({url:short,hops:[short,mobile],links:mobileLinks,redirectFrom:short,
    canonical:publicUrl,title:'SYNTH_PRIVATE',preview:'https://img.kwimgs.com/SYNTH_PRIVATE.jpg'});
  const f=make();
  assert.equal((await f.adapter.scan(f.ctx)).status,'completed');
  const work=f.events.find(e=>e.type==='item').item;
  assert.equal(work.sourceUrl,publicUrl);
  assert.equal(work.contentId,mobileId);
  assert.doesNotMatch(JSON.stringify(f.events),/chenzhongtech|photoId|SYNTH_PRIVATE|temporary/);
  const save=make();
  save.ctx.request.items=[work];
  assert.equal((await save.adapter.download(save.ctx)).status,'completed');
  assert.equal(save.calls.length,1);
  assert.doesNotMatch(JSON.stringify(save.events),/chenzhongtech|photoId|SYNTH_PRIVATE|temporary/);
});
test('the mobile landing page must be redirected directly from the requested official short link',async()=>{
  for(const [url,hops,redirectFrom] of [[short,[mobile],short],[short,[short,mobile],undefined],
    [short,[short,mobile],'unrelated'],[publicUrl,[publicUrl,mobile],publicUrl],
    [short,[short,publicUrl,mobile],short],['https://www.kuaishou.com/f/a',['https://www.kuaishou.com/f/a',mobile],'https://www.kuaishou.com/f/a']]){
    const f=fixture({url,hops,redirectFrom,links:mobileLinks});
    assert.equal((await f.adapter.scan(f.ctx)).reasonCode,'source_changed');
    assert.ok(f.rejected.includes(mobile));
  }
  const direct=fixture({url:mobile,links:mobileLinks});
  assert.equal((await direct.adapter.scan(direct.ctx)).reasonCode,'invalid_source');
  assert.equal(direct.opens(),0);
});
test('mobile shares reject imitation domains, credentials, malformed paths, inconsistent and repeated photoIds',async()=>{
  for(const bad of [mobile.replace('https:','http:'),mobile.replace('.com/','.com.evil.invalid/'),mobile.replace('v.m.','user@v.m.'),
    mobile.replace('.com/','.com:8443/'),mobile.replace('/fw/','/else/../fw/'),mobile.replace('/fw/','/fW/'),
    mobilePath,mobile+'#fragment',mobile+'&photoId='+mobileId,mobile+'&%70hotoId='+mobileId,mobile+'&photoid=Other',
    mobile.replace('photoId='+mobileId,'photoId=Other'),mobile.replaceAll(mobileId,'short'),mobile.replace(mobileId,mobileId+'/extra')]){
    const f=fixture({url:short,hops:[short,bad],redirectFrom:short,links:mobileLinks});
    assert.equal((await f.adapter.scan(f.ctx)).reasonCode,'source_changed');
    assert.ok(f.rejected.includes(bad));
  }
});
test('an approved mobile destination does not authorize changed identity, CDN, or playback',async()=>{
  for(const patch of [{hops:[short,mobile,detail]},{canonical:detail},{canonical:mobile.replaceAll(mobileId,'SynthKwai123457')}]){
    const f=fixture({url:short,hops:[short,mobile],links:mobileLinks,redirectFrom:short,...patch});
    assert.equal((await f.adapter.scan(f.ctx)).reasonCode,'source_changed');
  }
  for(const [text,code] of [['登录后查看','auth_required'],['打开快手 App 查看完整作品','app_required'],
    ['请在快手客户端内查看','app_required'],['作者禁止下载','save_forbidden'],['','save_permission_unknown']]){
    const f=fixture({url:short,hops:[short,mobile],redirectFrom:short,links:[],text});
    assert.equal((await f.adapter.scan(f.ctx)).reasonCode,code);
    assert.equal(f.events.some(e=>e.type==='item'),false);
    assert.doesNotMatch(JSON.stringify(f.events),/chenzhongtech|photoId|SYNTH_PRIVATE/);
  }
  const file=fixture({url:short,hops:[short,mobile],redirectFrom:short,links:[link(mobileOrigin+'/media.mp4',{id:mobileId})]});
  assert.equal((await file.adapter.scan(file.ctx)).reasonCode,'save_permission_unknown');
});

test('short directly to desktop cannot disagree on photoId even without a mobile hop',async()=>{
  for(const target of [publicUrl+'?photoId=Another12345678',publicUrl+'?photoId='+mobileId+'&photoId='+mobileId]){
    const f=fixture({url:short,hops:[short,target],redirectFrom:short,links:mobileLinks});
    assert.equal((await f.adapter.scan(f.ctx)).reasonCode,'source_changed');
    assert.deepEqual(f.allowed,[short]);
    assert.deepEqual(f.calls,[]);
  }
  const stale=fixture({url:publicUrl,canonical:publicUrl+'?photoId=Another12345678',links:mobileLinks});
  assert.equal((await stale.adapter.scan(stale.ctx)).reasonCode,'source_changed');
});
test('post-redirect public URLs cannot contradict the pinned mobile photoId',async()=>{
  for(const next of [publicUrl+'?photoId=Another12345678',publicUrl+'?photoId='+mobileId+'&photoId='+mobileId]){
    const f=fixture({url:short,hops:[short,mobile,next],links:mobileLinks,redirectFrom:short});
    assert.equal((await f.adapter.scan(f.ctx)).reasonCode,'source_changed');
    assert.ok(f.rejected.includes(next));
  }
});

test('a parsing document must never grant a premature save before a denial arrives',async()=>{
  const f=fixture({snapshots:reads=>reads<4?{readyState:'loading',links:[link()]}:{links:[link()],text:'作者禁止下载'}});
  assert.equal((await f.adapter.download(f.ctx)).reasonCode,'save_forbidden');
  assert.equal(f.calls.length,0);
  const stalled=fixture({snapshots:[{readyState:'loading',links:[link()]}]});
  assert.equal((await stalled.adapter.download(stalled.ctx)).reasonCode,'save_permission_unknown');
  assert.equal(stalled.calls.length,0);
});

for(const [navError,suffix] of [['TimeoutError','timeout'],['Error','network']]){
  test('sanitized navigation stage for '+suffix,async()=>{
    for(const [stage,patch] of [
      ['before',{hops:[]}],['short',{url:short}],['redirect',{url:short,shortResponse:true}],
      ['mobile',{url:short,hops:[short,mobile],redirectFrom:short}],['direct',{url:detail}]
    ]){
      const f=fixture({navError,childFrame:true,...patch});
      const result=await f.adapter.scan(f.ctx);
      assert.equal(result.reasonCode,'ks_'+stage+'_'+suffix);
      assert.equal(result.status,'needs_action');
      assert.equal(f.allowed.filter(v=>v==='sub-doc').length,1);
      assert.doesNotMatch(JSON.stringify(f.events),/PRIVATE|photoId|https|thumb|作品/);
      assert.equal(f.closed(),1);
    }
  });
}
test('a rejected or stalled continue command stops the owned page before another hop',async()=>{
  for(const [fault,code] of [['reject','ks_intercept_network'],['stalled','ks_intercept_timeout']]){
    const f=fixture({interceptError:fault});
    assert.equal((await f.adapter.scan(f.ctx)).reasonCode,code);
    assert.equal(f.closed(),1);
    assert.doesNotMatch(JSON.stringify(f.events),/PRIVATE|photoId|https/);
  }
});
