import './fixtures/offline-network.mjs';
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as pause} from 'node:timers/promises';
import {chromium} from 'playwright';
import {verifiedBrowser,selectBrowser} from '../src/shared/installed-browser.mjs';
import {kuaishouAdapter} from '../src/adapters/kuaishou.mjs';
import {DiagnosticCollector,diagnosticEntry} from '../src/shared/diagnostics.mjs';

const work='SynthKwai123456',short='https://v.kuaishou.com/testdoc';
const mobile='https://v.m.chenzhongtech.com/fw/photo/'+work+'?photoId='+work+'&tracking=FIXTURE_PRIVATE';
const desktop='https://www.kuaishou.com/short-video/'+work;
let browser;
before(async()=>{
  const {file}=await verifiedBrowser(selectBrowser().file);
  browser=await chromium.launch({executablePath:file,chromiumSandbox:true,headless:true});
});
after(async()=>browser?.close());

// Shorten the shared deadline, but use real Chromium redirects and document
// commits. Every main-document interception is fulfilled or held locally.
async function run(mode){
  const context=await browser.newContext({acceptDownloads:false,serviceWorkers:'block'});
  const seen=[],events=[],diagnostics=new DiagnosticCollector();
  const create=context.newCDPSession.bind(context),open=context.newPage.bind(context);
  const budget=1600;
  context.newPage=async()=>{
    const page=await open(),go=page.goto.bind(page);
    page.goto=(url,opts)=>go(url,{...opts,timeout:Math.min(opts.timeout,budget)});
    return page;
  };
  context.newCDPSession=async page=>{
    const session=await create(page),send=session.send.bind(session),urls=new Map();
    session.on('Fetch.requestPaused',e=>urls.set(e.requestId,e.request.url));
    session.send=async(method,params)=>{
      if(method!=='Fetch.continueRequest')return send(method,params);
      const {requestId}=params,target=urls.get(requestId);
      seen.push(target);
      if(target===short||target===mobile){
        if(target===mobile&&mode==='recheck')return {};
        if(mode==='late')await pause(520);
        return send('Fetch.fulfillRequest',{requestId,responseCode:302,
          responseHeaders:[{name:'Location',value:target===short?mobile:desktop}],body:''});
      }
      if(target!==desktop)return send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});
      if(mode==='browserTimeout')return send('Fetch.failRequest',{requestId,errorReason:'TimedOut'});
      if(mode==='late'||mode==='direct'||mode==='fast')return {};
      return send('Fetch.fulfillRequest',{requestId,responseCode:mode==='restricted'?429:200,
        responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],
        body:Buffer.from('<body>作者禁止下载 FIXTURE_PRIVATE</body>').toString('base64')});
    };
    return session;
  };
  const source={platform:'kuaishou',kind:'single',url:mode==='direct'?desktop:short};
  const result=await kuaishouAdapter({open:async()=>context,navigationMs:budget}).scan({
    request:{source},diagnostics,signal:AbortSignal.timeout(12000),emit:async(type,p)=>events.push({type,...p})});
  const rows=diagnostics.snapshot();
  assert.equal(result.status,'needs_action');
  assert.equal(events.some(e=>e.type==='item'||e.type==='receipt'),false);
  assert.doesNotMatch(JSON.stringify({rows,events,result}),/https|SynthKwai|tracking|photoId|PRIVATE|testdoc|chenzhongtech|kuaishou\.com/);
  return {seen,rows,reason:result.reasonCode};
}

for(const mode of ['late','direct','fast','browserTimeout','restricted','recheck','denied']){
  test('isolated main-document phases: '+mode,async()=>{
    const {seen,rows,reason}=await run(mode);
    assert.deepEqual(seen,mode==='direct'?[desktop]:[short,mobile,desktop]);
    assert.equal(reason,({late:'ks_chain_timeout',direct:'ks_direct_timeout',fast:'ks_direct_timeout',
      browserTimeout:'ks_direct_timeout',restricted:'rate_limited',recheck:'save_forbidden',denied:'save_forbidden'})[mode]);
    assert.deepEqual(rows.map(r=>r.ksStage),mode==='direct'?['direct']:['short','mobile',mode==='recheck'?'recheck':'direct']);
    assert.deepEqual(rows.map(r=>r.ksResponse),mode==='direct'?[false]:[true,mode!=='recheck',['denied','restricted','recheck'].includes(mode)]);
    assert.equal(rows.at(-1).ksRecheck,mode==='recheck');
    assert.equal(rows.at(-1).ksCommitted,['denied','restricted','recheck'].includes(mode));
    assert.equal(rows.at(-1).status,mode==='restricted'?429:['denied','recheck'].includes(mode)?200:undefined);
    for(const r of rows){
      assert.ok(Number.isInteger(r.ksStartMs)&&r.ksStartMs>=0);
      assert.ok(Number.isInteger(r.ksWaitMs)&&r.ksWaitMs>=0);
      assert.ok(Buffer.byteLength(JSON.stringify(r))<=300);
    }
    if(mode==='late'){
      assert.ok(rows[2].ksStartMs>=1000);
      assert.ok(rows[2].ksWaitMs<1000);
    }
    if(mode==='direct')assert.ok(rows[0].ksWaitMs>=1300);
    if(mode==='recheck'){
      assert.equal(rows[0].ksRecheck,false);assert.equal(rows[1].ksRecheck,false);
      assert.equal(rows[1].ksCommitted,false);
    }
  });
}
test('navigation diagnostics reject extra fields and out-of-bound values',()=>{
  const row={ksStage:'direct',ksStartMs:12,ksWaitMs:1300,ksResponse:true,ksCommitted:false,ksRecheck:false,status:302};
  assert.deepEqual(diagnosticEntry({...row,host:'douyinpic.com',failure:'private',path:mobile,url:desktop}),row);
  for(const patch of [{ksStage:'private'},{ksStartMs:-1},{ksWaitMs:100001},{ksWaitMs:'12'},
    {ksRecheck:1},{ksResponse:false},{ksCommitted:'y'},{status:1000},{ksRecheck:true}])
    assert.equal(diagnosticEntry({...row,...patch}),null);
});
