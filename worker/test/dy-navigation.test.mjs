import './fixtures/offline-network.mjs';
import {selectBrowser} from '../src/shared/installed-browser.mjs';
import {chromium} from 'playwright';
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {scanPage} from '../src/shared/scanner.mjs';
import {browserAdapter} from '../src/shared/browser-adapter.mjs';

let browser;
before(async()=>{browser=await chromium.launch({headless:true,executablePath:selectBrowser().file});});
after(async()=>browser?.close());
const site='https://www.douyin.com';
const data={aweme_id:'123',video:{play_addr:{url_list:['https://synthetic.invalid/preview.mp4']}}};
const html='<body><script>window._ROUTER_DATA='+JSON.stringify(data)+'</script></body>';
async function fixture(t,{status=200,body=html,url=site+'/video/123',kind='single'}={}){
  const context=await browser.newContext({serviceWorkers:'block'});
  t.after(()=>context.close());
  const page=await context.newPage(),events=[],documents=[];
  await context.route('**/*',r=>{
    if(!r.request().isNavigationRequest())return r.abort();
    documents.push(r.request().url());
    return r.fulfill({status,contentType:'text/html; charset=utf-8',body});
  });
  const source={platform:'douyin',kind,url};
  const emit=async(type,payload)=>events.push({type,...payload});
  const run=opts=>scanPage(page,{source,emit,maxRounds:2,waitMs:0,...opts});
  return {run,page,context,source,events,documents,emit};
}
for(const [status,code] of [[401,'auth_required'],[403,'auth_required'],[429,'rate_limited'],[503,'input_required']]){
  test('main document '+status+' overrides matching stale detail before preparation',async t=>{
    const f=await fixture(t,{status});
    let prepared=0;
    const result=await f.run({prepare:async()=>{prepared++;}});
    assert.equal(result.reasonCode,code);
    assert.equal(prepared,0);
    assert.deepEqual(f.events.map(x=>x.type),['needs_action']);
  });
}
test('short URL with a restricted final document stops before repeat navigation',async t=>{
  const f=await fixture(t,{url:'https://v.douyin.com/SyntheticOnly/',status:429});
  const result=await browserAdapter('douyin',{open:async()=>f.context}).scan({request:{source:f.source},signal:new AbortController().signal,emit:f.emit});
  assert.equal(result.reasonCode,'rate_limited');
  assert.equal(f.documents.length,1);
});
for(const change of ['history','document','challenge','rate-limit','reload']){
  test('never publish old work after a publication gate with '+change,async t=>{
    const f=await fixture(t);
    let changed=false;
    const result=await f.run({beforePublish:async()=>{
      if(changed)return;
      changed=true;
      if(change==='history')await f.page.evaluate(()=>{history.replaceState({},'','/video/456');history.replaceState({},'','/video/123');});
      if(change==='document'){await f.page.goto(site+'/video/456');await f.page.goto(f.source.url);}
      if(change==='challenge')await f.page.evaluate(()=>document.body.append('请完成安全验证'));
      if(change==='reload')await f.page.reload();
      if(change==='rate-limit'){
        await f.page.route('**/*',r=>r.fulfill({status:429,contentType:'text/html',body:html}));
        await f.page.goto(f.source.url);
      }
    }});
    assert.equal(changed,true);
    assert.equal(result.reasonCode,change==='challenge'?'challenge':change==='rate-limit'?'rate_limited':'source_changed');
    assert.equal(f.events.filter(e=>e.type==='item').length,0);
  });
}
test('a child frame 429 is not proof that the main document was limited',async t=>{
  const f=await fixture(t,{body:html+'<iframe src="/frame"></iframe>'});
  await f.page.route('**/frame',r=>r.fulfill({status:429,body:''}));
  assert.equal((await f.run()).status,'completed');
});

for(const route of ['jingxuan','discover','user/fixture']){
  test('preserve the explicit modal work on '+route,async t=>{
    const f=await fixture(t,{url:site+'/'+route+'?modal_id=123'});
    assert.equal((await f.run()).status,'completed');
    assert.deepEqual(f.events.filter(e=>e.type==='item').map(e=>e.item.contentId),['123']);
  });
}
test('a conflicting modal on a direct URL cannot identify the work',async t=>{
  const f=await fixture(t,{url:site+'/video/123?modal_id=456'});
  assert.equal((await f.run()).reasonCode,'source_changed');
  assert.equal(f.events.some(e=>e.type==='item'),false);
});
