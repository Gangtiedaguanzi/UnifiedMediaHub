import './fixtures/offline-network.mjs';
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {selectBrowser,verifiedBrowser} from '../src/shared/installed-browser.mjs';
import {kuaishouAdapter} from '../src/adapters/kuaishou.mjs';
import {DiagnosticCollector} from '../src/shared/diagnostics.mjs';

const id='SynthKwai123456',short='https://v.kuaishou.com/testdoc';
const desktop='https://www.kuaishou.com/short-video/'+id;
const photo='https://www.kuaishou.com/photo/'+id;
const mobile='https://v.m.chenzhongtech.com/fw/photo/'+id+'?photoId='+id;
const tracked=mobile+'&tracking=SYNTH_PRIVATE';
const hint=url=>'<'+url+'>; rel="alternate"; type="text/html"';
const link=i=>'<a data-media-index="'+i+'" download href="https://cdn.kwimgs.com/SYNTH_PRIVATE-'+i+'.jpg">下载图片</a>';
const gallery='<section data-photo-id="'+id+'" data-gallery-count="2">'+link(1)+link(2)+'</section>';
let browser;
before(async()=>{
  const {file}=await verifiedBrowser(selectBrowser().file);
  browser=await chromium.launch({executablePath:file,chromiumSandbox:true,headless:true});
});
after(async()=>browser?.close());

// The production adapter sees only browser events from synthetic HTTP redirects.
// No test hook injects a candidate address, response or ID into the adapter.
async function run({via=false,header=hint(via?photo:mobile),body=gallery,redirect,
    directStatus,altStatus=200,review=true,indices,denyAfterFirst=false,cancel=false,
    holdAlternate=false,budget=1400}={}){
  const context=await browser.newContext({acceptDownloads:false,serviceWorkers:'block'});
  const open=context.newPage.bind(context),attach=context.newCDPSession.bind(context);
  const requests=[],events=[],calls=[],transferred=[],timeouts=[],diagnostics=new DiagnosticCollector();
  const abort=new AbortController();
  let active,confirmations=0;
  context.newPage=async()=>{
    const page=await open(),go=page.goto.bind(page);
    active=page;
    page.goto=(url,opts)=>{timeouts.push(opts.timeout);return go(url,opts)};
    return page;
  };
  context.newCDPSession=async page=>{
    const session=await attach(page),send=session.send.bind(session),targets=new Map();
    session.on('Fetch.requestPaused',e=>targets.set(e.requestId,e.request.url));
    session.send=async(method,params)=>{
      if(method!=='Fetch.continueRequest')return send(method,params);
      const {requestId}=params,url=targets.get(requestId);
      requests.push(url);
      const reply=(responseCode,headers,html='')=>send('Fetch.fulfillRequest',{requestId,responseCode,
        responseHeaders:Object.entries(headers).map(([name,value])=>({name,value})),
        body:Buffer.from(html).toString('base64')});
      const html=(code,content)=>reply(code,{'Content-Type':'text/html; charset=utf-8'},
        '<!doctype html><title>'+(url===desktop?'Public':'SYNTH_PRIVATE')+'</title><link rel="icon" href="data:,">'+content);
      if(url===short)return reply(302,{Location:via?tracked:desktop,...(header?{Link:header}:{})});
      if(url===tracked)return reply(302,{Location:desktop});
      if(url===desktop)return directStatus?html(directStatus,gallery):{};
      if(url!==mobile&&url!==photo)return send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});
      if(redirect)return reply(302,{Location:redirect});
      if(holdAlternate)return {};
      return html(altStatus,body);
    };
    return session;
  };
  const adapter=kuaishouAdapter({open:async()=>context,navigationMs:budget,wait:async()=>{},
    transfer:async({asset,item})=>{
      calls.push(asset.index);
      transferred.push(asset.url);
      if(denyAfterFirst)await active.evaluate(()=>document.body.append('作者禁止下载'));
      return {status:'completed',mediaIndex:asset.index,contentKey:item.key,bytes:1};
    }});
  const source={platform:'kuaishou',kind:'single',url:short};
  const items=indices?[{platform:'kuaishou',contentId:id,sourceUrl:desktop,mediaResolved:true,
    media:indices.map(index=>({index,kind:'image'}))}]:[];
  try{
    const result=await adapter[indices?'download':'scan']({request:{source,items,paths:{}},diagnostics,
      allowKuaishouReview:review,signal:abort.signal,controls:{waitFor:async()=>{
        confirmations++;
        if(cancel)abort.abort(new Error('cancelled'));
        abort.signal.throwIfAborted();
      }},emit:async(type,p)=>events.push({type,...p})});
    const rows=diagnostics.snapshot();
    assert.doesNotMatch(JSON.stringify({rows,events,result}),/SYNTH_PRIVATE|chenzhongtech|photoId|testdoc|kwimgs/);
    assert.doesNotMatch(JSON.stringify(rows),/SynthKwai|https/);
    return {requests,calls,transferred,events,rows,result,confirmations,timeouts};
  }finally{await context.close();}
}

test('a redirect can offer one unvisited same-work mobile page, bound to the public work',async()=>{
  const r=await run();
  assert.deepEqual(r.requests,[short,desktop,mobile]);
  assert.equal(r.confirmations,1);
  assert.equal(r.result.completeness,'complete');
  const item=r.events.find(e=>e.type==='item').item;
  assert.equal(item.sourceUrl,desktop);
  assert.deepEqual(item.media.map(m=>m.index),[1,2]);
  assert.equal(r.calls.length,0);
  const phases=r.rows.filter(x=>x.ksStage);
  assert.deepEqual(phases.map(r=>r.ksStage),['short','direct','recheck']);
  assert.ok(phases[1].ksWaitMs<1000);
  assert.ok(r.timeouts[1]>0&&phases[1].ksWaitMs+r.timeouts[1]<=1401);
});
test('two redirects plus an explicit distinct official page retain the retry mask',async()=>{
  const card=i=>'<figure data-media-index="'+i+'">'+link(i).replace(/ data-media-index="\d+"/,'')+'</figure>';
  const body='<section data-photo-id="'+id+'" data-gallery-count="2">'+card(2)+card(1)+'</section>';
  const r=await run({via:true,indices:[2],body});
  assert.deepEqual(r.requests,[short,tracked,desktop,photo]);
  assert.equal(r.confirmations,1);
  assert.deepEqual(r.calls,[2]);
  assert.deepEqual(r.transferred,['https://cdn.kwimgs.com/SYNTH_PRIVATE-2.jpg']);
  assert.deepEqual(r.events.filter(e=>e.type==='receipt').map(e=>e.receipt.mediaIndex),[2]);
  assert.equal(r.result.status,'completed');
});
test('late revocation on the alternate retains the first receipt and stops transfer',async()=>{
  const r=await run({indices:[1,2],denyAfterFirst:true});
  assert.equal(r.result.reasonCode,'save_forbidden');
  assert.deepEqual(r.calls,[1]);
  assert.deepEqual(r.events.filter(e=>e.type==='receipt').map(e=>e.receipt.mediaIndex),[1]);
});
test('an alternate cannot redirect to the desktop, a foreign work or itself',async()=>{
  for(const redirect of [desktop,desktop+'X',mobile]){
    const r=await run({redirect,indices:[1],budget:900});
    assert.deepEqual(r.requests,[short,desktop,mobile]);
    assert.equal(r.result.reasonCode,'source_changed');
    assert.deepEqual(r.calls,[]);
  }
});
test('alternate page still requires matching save controls and obeys main document barriers',async()=>{
  for(const [options,code] of [
    [{body:'<video></video>'},'ks_player_visible'],
    [{body:gallery.replace(id,'Other')},'save_permission_unknown'],
    [{body:'安全验证'+gallery},'challenge'],[{body:'作者禁止下载'+gallery},'save_forbidden'],
    [{altStatus:401},'auth_required'],[{altStatus:403},'save_permission_unknown'],[{altStatus:429},'rate_limited'],
    [{holdAlternate:true},'ks_manual_timeout']
  ]){
    const r=await run({...options,indices:[1],budget:1050});
    assert.equal(r.result.reasonCode,code);
    assert.deepEqual(r.calls,[]);
    assert.equal(r.confirmations,1);
    assert.equal(r.requests.length,3);
  }
});
test('a returned desktop document or access barrier always wins',async()=>{
  for(const directStatus of [200,401,403,429]){
    const r=await run({directStatus});
    assert.deepEqual(r.requests,[short,desktop]);
    assert.equal(r.confirmations,0);
    assert.equal(r.result.status,directStatus===200?'completed':'needs_action');
  }
});
test('no trusted alternate leaves the original deadline and no speculative requests',async()=>{
  for(const header of ['',hint(mobile.replaceAll(id,'OtherKwai123456')),hint(mobile+'&tracking=SYNTH_PRIVATE'),
    hint(mobile+'&photoId='+id),hint(mobile.replace('.com/','.com.invalid/')),hint(desktop),hint(mobile)+', '+hint(photo),
    hint('https://m.gifshow.com/fw/photo/'+id)]){
    const r=await run({header,budget:460});
    assert.deepEqual(r.requests,[short,desktop]);
    assert.equal(r.confirmations,0);
    assert.equal(r.result.reasonCode,'ks_direct_timeout');
    assert.ok(r.rows.find(x=>x.ksStage==='direct').ksWaitMs>=270);
  }
});
test('the single-scan probe cannot enable review and cancellation prevents a second page',async()=>{
  const r=await run({review:false,budget:650});
  assert.deepEqual(r.requests,[short,desktop]);
  assert.equal(r.confirmations,0);
  await assert.rejects(run({cancel:true}),/cancelled/);
});
