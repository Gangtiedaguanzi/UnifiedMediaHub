import './fixtures/offline-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {chromium} from 'playwright';
import {selectBrowser,verifiedBrowser} from '../src/shared/installed-browser.mjs';
import {kuaishouAdapter} from '../src/adapters/kuaishou.mjs';

const id='SynthKwai123456', short='https://v.kuaishou.com/testdoc';
const mobile='https://v.m.chenzhongtech.com/fw/photo/'+id+'?photoId='+id+'&tracking=SYNTH_PRIVATE';
const desktop='https://www.kuaishou.com/short-video/'+id;
const asset='https://cdn.kwimgs.com/synthetic.mp4';

function setup({land=mobile, redirected=true, observed=true, closeLate=0, mobileStatus, mobileURL, next=desktop,
  text='', directStatus=200, cancel=false, firstFailure='TimeoutError', withSave=true, timeoutAgain=false,
  redirectAgain=false, secondFailure, allowReview=false, confirm=true, wrongParent=false, directResponse=0,
  firstNet,secondNet}={}) {
 const events=[],urls=[],ops=[],calls=[],abort=new AbortController();
 const browser={
  async newPage(){
   const pos=urls.length;
   const guard=new EventEmitter(),page=new EventEmitter();
   let current='about:blank';
   Object.assign(page,{mainFrame:()=>page,context:()=>browser,url:()=>current});
   guard.send=async(method,params)=>{
    if(method==='Page.getFrameTree')return {frameTree:{frame:{id:'main'}}};
    if(method==='Fetch.failRequest')ops.push('rejected');
   };
   page.guard=guard;
   const nav=async(url,key,prev)=>{
    for(const listener of guard.listeners('Fetch.requestPaused'))
     await listener({requestId:key,redirectedRequestId:prev,frameId:'main',request:{url,method:'GET'}});
   };
   const response=(url,status)=>({status:()=>status,url:()=>url,request:()=>({isNavigationRequest:()=>true,frame:()=>page})});
   const failed=(target,info)=>{
    if(info)page.emit('requestfailed',{frame:()=>info.child?{}:page,isNavigationRequest:()=>!info.resource,
     url:()=>info.url??target,failure:()=>({errorText:info.code})});
   };
   page.close=async()=>{
    ops.push('close');
    if(closeLate)page.emit('response',response(land,closeLate));
    if(cancel)abort.abort(new Error('test-cancel'));
   };
   page.goto=async(url)=>{
    urls.push(url);ops.push('goto');
    if(pos===0){
     await nav(short,'first');
     if(observed)page.emit('response',response(short,302));
     await nav(land,'second',redirected?'first':undefined);
     if(mobileStatus)page.emit('response',response(land,mobileStatus));
     if(redirectAgain)await nav(desktop,'third',wrongParent?'other':'second');
     if(directResponse)page.emit('response',response(desktop,directResponse));
     if(mobileURL)current=mobileURL;
     failed(redirectAgain?desktop:land,firstNet);
     throw Object.assign(new Error('SYNTH_PRIVATE'),{name:firstFailure});
    }
    await nav(next,'desktop');
    failed(next,secondNet);
    if(timeoutAgain||secondFailure)throw Object.assign(new Error('SYNTH_PRIVATE'),{name:secondFailure??'TimeoutError'});
    current=next;return response(next,directStatus);
   };
   page.evaluate=async(fn,expected)=>{
    assert.equal(expected,id);
    const link={href:asset,innerText:'下载视频',closest:s=>s.includes('data-photo-id')?link:null,
     checkVisibility:()=>true,getAttribute:key=>key==='data-photo-id'?id:null,hasAttribute:()=>false};
    return fn(expected,{URL:current,title:'SYNTH_PRIVATE',body:{innerText:text},readyState:'complete',
     querySelector:()=>null,querySelectorAll:s=>s==='a[href]'&&withSave?[link]:[]});
   };
   return page;
  },
  newCDPSession:async p=>p.guard,
  close:async()=>ops.push('done')
 };
 const adapter=kuaishouAdapter({open:async()=>browser,wait:async()=>{},
  transfer:async({item,asset})=>{calls.push([item.contentId,asset.index]);return {status:'completed'};}});
 const source={platform:'kuaishou',kind:'single',url:short};
 const ctx={request:{source,paths:{}},signal:abort.signal,allowKuaishouReview:allowReview,
  controls:{waitFor:async command=>{
    assert.equal(command,'continue');ops.push('confirm');
    if(!confirm)abort.abort(new Error('cancel-review'));
    abort.signal.throwIfAborted();return {command};
  }},emit:async(type,event)=>events.push({type,...event})};
 return {scan:()=>adapter.scan(ctx),download:async()=>{
  ctx.request.items=[{platform:'kuaishou',contentId:id,sourceUrl:desktop,mediaResolved:true,media:[{index:1,kind:'video'}]}];
  return adapter.download(ctx);
 },urls,events,calls,ops};
}

test('confirmed short redirect and no mobile document: close first, open the same work once without tracking',async()=>{
 const f=setup();
 const result=await f.scan();
 assert.deepEqual(f.urls,[short,desktop]);
 assert.deepEqual(f.ops,['goto','close','goto','done']);
 assert.equal(result.status,'completed');
 assert.equal(result.completeness,'partial');
 assert.equal(f.events.find(e=>e.type==='item').item.sourceUrl,desktop);
 assert.doesNotMatch(JSON.stringify(f.events),/SYNTH_PRIVATE|photoId|chenzhongtech|synthetic.mp4/);
 assert.deepEqual(f.calls,[]);
});

test('resuming a mobile share still requires fresh explicit desktop permission for the selected work',async()=>{
 const f=setup();
 assert.equal((await f.download()).status,'completed');
 assert.deepEqual(f.calls,[[id,1]]);
 for(const [patch,expected] of [
  [{text:'作者禁止下载'},'save_forbidden'],[{directStatus:401},'auth_required'],[{directStatus:429},'rate_limited'],
  [{text:'安全验证'},'challenge'],[{withSave:false},'save_permission_unknown'],
  [{next:desktop+'?photoId=Other'},'source_changed'],[{next:desktop+'X'},'source_changed'],
  [{timeoutAgain:true},'ks_recheck_timeout'],[{secondFailure:'Error'},'ks_recheck_network']
 ]){
  const probe=setup(patch);
  assert.equal((await probe.download()).reasonCode,expected);
  assert.equal(probe.urls.length,2);assert.deepEqual(probe.calls,[]);
 }
});

test('no alternate navigation without proof, on a real response, or after a document switch',async()=>{
 for(const patch of [{observed:false},{redirected:false},{land:mobile+'&photoId='+id},{firstFailure:'Error'},
  {mobileURL:mobile},{mobileStatus:200},{mobileStatus:401},{mobileStatus:403},{mobileStatus:429},{closeLate:429}]){
  const f=setup(patch);
  assert.equal((await f.scan()).status,'needs_action');
  assert.deepEqual(f.urls,[short]);assert.deepEqual(f.calls,[]);
 }
});

test('cancellation during retirement of a timed-out document prevents any second navigation',async()=>{
 const f=setup({cancel:true});
 await assert.rejects(f.scan(),/test-cancel/);
 assert.deepEqual(f.urls,[short]);assert.deepEqual(f.calls,[]);
});

test('a mobile redirect to the direct site in the original navigation is not a second attempt',async()=>{
 const f=setup({mobileStatus:302,redirectAgain:true});
 assert.equal((await f.scan()).reasonCode,'ks_direct_timeout');
 assert.deepEqual(f.urls,[short]);
});

test('an observed login, denial or rate limit takes precedence over a later navigation timeout',async()=>{
 for(const [status,reason] of [[401,'auth_required'],[403,'save_permission_unknown'],[429,'rate_limited'],[410,'work_unavailable']]){
  for(const field of ['mobileStatus','closeLate']){
   const f=setup({[field]:status});
   assert.equal((await f.scan()).reasonCode,reason);
   assert.deepEqual(f.urls,[short]);
   assert.deepEqual(f.calls,[]);
  }
 }
});

test('a real isolated browser retires the stalled mobile request before validating the desktop document',async()=>{
 const seen=[],events=[];
 const {file}=await verifiedBrowser(selectBrowser().file);
 const browser=await chromium.launch({executablePath:file,chromiumSandbox:true,headless:true});
 try{
  const context=await browser.newContext({acceptDownloads:false,serviceWorkers:'block'});
  const create=context.newCDPSession.bind(context),open=context.newPage.bind(context);
  context.newPage=async()=>{
   const p=await open(),go=p.goto.bind(p);
   p.goto=(url,opts)=>go(url,{...opts,timeout:url===short?1500:5000});
   return p;
  };
  context.newCDPSession=async page=>{
   const session=await create(page),send=session.send.bind(session);
   const routes=new Map();
   session.on('Fetch.requestPaused',e=>routes.set(e.requestId,e.request.url));
   session.send=async(method,params)=>{
    if(method!=='Fetch.continueRequest')return send(method,params);
    const target=routes.get(params.requestId);
    seen.push(target);
    if(target===short)return send('Fetch.fulfillRequest',{requestId:params.requestId,
     responseCode:302,responseHeaders:[{name:'Location',value:mobile}],body:''});
    if(target===mobile)return {}; // no response until the first page closes
    if(target!==desktop)return send('Fetch.failRequest',{requestId:params.requestId,errorReason:'BlockedByClient'});
    const body='<html><head><link rel="icon" href="data:,"></head><body><section data-photo-id="'+id+
      '" data-media-count="1"><a href="'+asset+'" download>Download</a></section></body></html>';
    return send('Fetch.fulfillRequest',{requestId:params.requestId,responseCode:200,
     responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],body:Buffer.from(body).toString('base64')});
   };
   return session;
  };
  const result=await kuaishouAdapter({open:async()=>context}).scan({
    request:{source:{kind:'single',platform:'kuaishou',url:short}},
    signal:AbortSignal.timeout(15000),emit:async(type,payload)=>events.push({type,...payload})
  });
  assert.deepEqual(seen,[short,mobile,desktop]);
  assert.equal(result.status,'completed');
  assert.equal(result.completeness,'complete');
  assert.equal(events[0].item.sourceUrl,desktop);
  assert.doesNotMatch(JSON.stringify(events),/tracking|photoId|chenzhongtech|SYNTH_PRIVATE/);
 }finally{await browser.close();}
});

const desktopTimeout={mobileStatus:302,redirectAgain:true,allowReview:true};
test('browser deadline on a confirmed retry is a timeout only for the current main request',async()=>{
 const net={code:'net::ERR_TIMED_OUT'};
 for(const [secondNet,want] of [
  [net,'ks_manual_timeout'],[{code:'net::ERR_CONNECTION_TIMED_OUT'},'ks_manual_timeout'],
  [{...net,child:true},'ks_manual_network'],[{...net,resource:true},'ks_manual_network'],
  [{...net,url:mobile},'ks_manual_network'],[{code:'net::ERR_ABORTED'},'ks_manual_network'],
  [{code:'net::ERR_TIMED_OUT SYNTH_PRIVATE'},'ks_manual_network']
 ]){
  const f=setup({...desktopTimeout,secondNet,secondFailure:'Error'});
  assert.equal((await f.scan()).reasonCode,want);
  assert.deepEqual(f.ops,['goto','close','confirm','goto','done']);
  assert.doesNotMatch(JSON.stringify(f.events),/SYNTH_PRIVATE|photoId|https|ERR_/);
 }
});
test('browser timeouts grant no retry and cannot override a restricted response',async()=>{
 const fault={firstNet:{code:'net::ERR_TIMED_OUT'},firstFailure:'Error'};
 for(const [patch,want] of [
  [{},'ks_mobile_timeout'],[desktopTimeout,'ks_direct_timeout'],
  [{...desktopTimeout,directResponse:429},'rate_limited'],[{...desktopTimeout,directResponse:401},'auth_required']
 ]){
  const f=setup({...fault,...patch});
  assert.equal((await f.scan()).reasonCode,want);
  assert.deepEqual(f.ops,['goto','done']);
 }
});
test('the two verified redirects require a user action before a clean same-work retry',async()=>{
 const f=setup(desktopTimeout);
 assert.equal((await f.scan()).status,'completed');
 assert.deepEqual(f.ops,['goto','close','confirm','goto','done']);
 assert.deepEqual(f.urls,[short,desktop]);
 const prompt=f.events.filter(e=>e.awaitingInput);
 assert.equal(prompt.length,1);assert.equal(prompt[0].code,'ks_confirm_direct');
 assert.doesNotMatch(JSON.stringify(f.events),/SYNTH_PRIVATE|photoId|chenzhongtech/);
 assert.deepEqual(f.calls,[]);
});
test('no confirmation after a response, invalid chain, barrier, navigation or cancellation',async()=>{
 for(const patch of [{wrongParent:true},{mobileStatus:200},{observed:false},{directResponse:200},
   {directResponse:429},{directResponse:403},{directResponse:401},{closeLate:429},{mobileURL:desktop},{firstFailure:'Error'}]){
  const f=setup({...desktopTimeout,...patch});
  assert.equal((await f.scan()).status,'needs_action');
  assert.deepEqual(f.urls,[short]);assert.ok(!f.ops.includes('confirm'));
 }
 const f=setup({...desktopTimeout,confirm:false});
 await assert.rejects(f.scan(),/cancel-review/);
 assert.deepEqual(f.urls,[short]);assert.deepEqual(f.calls,[]);
});
test('confirmed retry still checks explicit permission, barriers and identity and cannot loop',async()=>{
 for(const [patch,code] of [[{timeoutAgain:true},'ks_manual_timeout'],[{secondFailure:'Error'},'ks_manual_network'],
  [{directStatus:429},'rate_limited'],[{text:'禁止下载'},'save_forbidden'],[{next:desktop+'1'},'source_changed'],
  [{withSave:false},'save_permission_unknown']]){
  const f=setup({...desktopTimeout,...patch});
  assert.equal((await f.download()).reasonCode,code);
  assert.deepEqual(f.urls,[short,desktop]);assert.deepEqual(f.calls,[]);
 }
});
