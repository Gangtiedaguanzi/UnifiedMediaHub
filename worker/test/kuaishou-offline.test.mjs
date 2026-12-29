import './fixtures/offline-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {selectBrowser} from '../src/shared/installed-browser.mjs';
import {openBrowser} from '../src/shared/browser.mjs';
import {kuaishouAdapter} from '../src/adapters/kuaishou.mjs';

async function fixture(t) {
  const dataRoot=await mkdtemp(path.join(os.tmpdir(),'umh-offline-ks-'));
  t.after(()=>rm(dataRoot,{recursive:true,force:true}));
  return {dataRoot,browserExecutable:selectBrowser().file};
}

test('anonymous share browsing cannot persist session state between operations',async t=>{
  const paths=await fixture(t);
  const first=await openBrowser(paths,'kuaishou',{headless:true});
  try {
    await first.addCookies([{url:'https://fixture.invalid',name:'fixture',value:'synthetic',expires:Math.floor(Date.now()/1000)+600}]);
    assert.equal((await first.cookies('https://fixture.invalid')).length,1);
  } finally {await first.close();}
  const next=await openBrowser(paths,'kuaishou',{headless:true});
  try {assert.equal((await next.cookies('https://fixture.invalid')).length,0);}
  finally {await next.close();}
});

for(const deferred of [false,true])test('isolated redirected document, stalled deferred script: '+deferred,async t=>{
  const paths=await fixture(t);
  const id='SynthKwai123456';
  const url='https://v.kuaishou.com/OfflineFixture/';
  const landing='https://v.m.chenzhongtech.com/fw/photo/'+id+'?photoId='+id+'&tracking=synthetic';
  const events=[],hops=[];
  let scriptHeld=false;
  const adapter=kuaishouAdapter({open:async(p,platform,opts)=>{
    const context=await openBrowser(p,platform,{...opts,headless:true});
    const create=context.newCDPSession.bind(context);
    if(deferred){
      const newPage=context.newPage.bind(context);
      context.newPage=async()=>{
        const page=await newPage(),goto=page.goto.bind(page);
        page.goto=(url,options)=>goto(url,{...options,timeout:2500});
        return page;
      };
    }
    context.newCDPSession=async page=>{
      const session=await create(page),send=session.send.bind(session);
      const urls=new Map();
      session.on('Fetch.requestPaused',e=>urls.set(e.requestId,e.request.url));
      // The production guard only receives documents. Hold the fixture script
      // in CDP without forwarding it as a document or making any network call.
      const on=session.on.bind(session);
      session.on=(name,listener)=>on(name,name==='Fetch.requestPaused'?event=>{
        if(event.resourceType==='Script'){scriptHeld=true;return;}
        return listener(event);
      }:listener);
      // Fulfill both documents in memory. No network call or player fetch.
      session.send=async(method,params)=>{
        if(deferred&&method==='Fetch.enable')return send(method,{patterns:[...params.patterns,{resourceType:'Script',urlPattern:'*'}]});
        if(method!=='Fetch.continueRequest')return send(method,params);
        const target=urls.get(params.requestId);
        hops.push(target);
        if(target===url)return send('Fetch.fulfillRequest',{requestId:params.requestId,responseCode:302,
          responseHeaders:[{name:'Location',value:landing}],body:''});
        if(target!==landing)return send('Fetch.failRequest',{requestId:params.requestId,errorReason:'BlockedByClient'});
        const html='<html><head>'+(deferred?'<script src="/synthetic-hang.js" defer></script>':'')+'<title>synthetic</title><link rel="icon" href="data:,"></head><body>'+
          '<section data-photo-id="'+id+'" data-media-count="1"><a download href="https://cdn.kwimgs.com/synthetic.png">Download</a></section></body></html>';
        return send('Fetch.fulfillRequest',{requestId:params.requestId,responseCode:200,
          responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],body:Buffer.from(html).toString('base64')});
      };
      return session;
    };
    return context;
  }});
  const result=await adapter.scan({request:{source:{kind:'single',platform:'kuaishou',url},paths},signal:new AbortController().signal,
    emit:async(type,value)=>events.push({type,...value})});
  assert.deepEqual(hops,[url,landing]);
  assert.equal(scriptHeld,deferred);
  assert.equal(result.status,'completed');
  assert.equal(events[0].item.sourceUrl,'https://www.kuaishou.com/short-video/'+id);
  assert.doesNotMatch(JSON.stringify(events),/photoId|chenzhongtech|tracking|synthetic/i);
});
