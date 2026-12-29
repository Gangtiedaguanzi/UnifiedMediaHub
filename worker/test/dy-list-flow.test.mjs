import './fixtures/offline-network.mjs';
import {selectBrowser} from '../src/shared/installed-browser.mjs';
import {chromium} from 'playwright';
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {browserAdapter} from '../src/shared/browser-adapter.mjs';
import {scanPage,scanBudget} from '../src/shared/scanner.mjs';

let browser;
before(async()=>{browser=await chromium.launch({headless:true,executablePath:selectBrowser().file});});
after(async()=>browser?.close());
const site='https://www.douyin.com',owner='fixture-owner',gallery='123';
const source={platform:'douyin',kind:'profile',url:site+'/user/'+owner,maxItems:3};
const tabs=active=>'<div role="tablist">'+['作品','喜欢','收藏'].map((label,i)=>
  '<button role="tab" aria-selected="'+(i===active)+'">'+label+'</button>').join('')+'</div>';
const grid='<div data-e2e="user-post-list"><a href="/note/123?tracking=synthetic">gallery</a>'+
  '<a href="/slides/123">duplicate</a><a href="/video/456">video</a><p>已经到底了</p></div>';
const candidate=(id=gallery)=>({platform:'douyin',key:'douyin:'+id,contentId:id,media:[],mediaResolved:false,selected:true,sourceUrl:site+'/note/'+id});
const image=n=>({url_list:['https://synthetic.invalid/image-'+n+'.png']});
const markup=raw=>'<body><script>window._ROUTER_DATA='+JSON.stringify(raw)+'</script></body>';
async function fixture(t,{list=tabs(0)+grid,status=200,transfer,account=false}={}){
  const context=await browser.newContext({serviceWorkers:'block'});
  t.after(()=>context.close());
  const events=[],documents=[],assets=[],page=await context.newPage();
  if(account)await context.addCookies([{name:'sessionid',value:'synthetic',domain:'.douyin.com',path:'/',secure:true}]);
  await context.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(!r.request().isNavigationRequest())return r.abort();
    documents.push(u.pathname);
    const body=u.pathname.startsWith('/user/')?list:markup({aweme_id:u.pathname.split('/').pop(),images:[image(1),image(2),image(3)]});
    return r.fulfill({status,contentType:'text/html; charset=utf-8',body});
  });
  const adapter=browserAdapter('douyin',{open:async()=>context,identity:async()=>({accountId:owner}),
    download:async({item,asset})=>{
      assets.push([item.contentId,asset.index,asset.url]);await transfer?.({page,count:assets.length});
      return {status:'completed',contentKey:item.key,mediaIndex:asset.index};
    }});
  const emit=async(type,payload)=>events.push({type,...payload});
  const signal=AbortSignal.timeout(8000);
  const scan=(controls,s=source)=>adapter.scan({request:{source:s},signal,emit,controls});
  const download=(items,s=source)=>adapter.download({request:{source:s,items,paths:{}},signal,emit});
  return {events,assets,documents,scan,download,page,emit,signal};
}

test('profile waits for explicit manual tab confirmation, deduplicates and retains gallery route',async t=>{
  const f=await fixture(t,{list:tabs(1)+grid});
  const controls={waitFor:async command=>{
    assert.equal(command,'continue');
    await f.page.evaluate(()=>document.querySelectorAll('[role=tab]').forEach((el,i)=>el.setAttribute('aria-selected',String(i===0))));
  }};
  const result=await f.scan(controls);
  assert.equal(result.status,'completed');assert.equal(result.completeness,'partial');
  assert.equal(f.events[0].code,'source_tab_required');assert.equal(f.events[0].awaitingInput,true);
  const items=f.events.filter(e=>e.type==='item').map(e=>e.item);
  assert.deepEqual(items.map(i=>i.sourceUrl),[site+'/note/123',site+'/video/456']);
  assert.ok(items.every(i=>!i.mediaResolved&&!i.media.length));
  assert.deepEqual(f.assets,[]);assert.deepEqual(f.documents,['/user/'+owner]);
});
test('API preview cannot preselect one image or bypass selected detail',async t=>{
  const f=await fixture(t,{list:tabs(0)+'<script>fetch("/aweme/v1/web/aweme/post/?sec_user_id=fixture-owner&max_cursor=0")</script>'});
  await f.page.route('**/aweme/**',r=>r.fulfill({json:{status_code:0,has_more:0,aweme_list:[{aweme_id:gallery,images:[image(1)]}]}}));
  const result=await f.scan();
  assert.equal(result.status,'completed');
  const items=f.events.filter(e=>e.type==='item').map(e=>e.item);
  assert.equal(items.length,1);assert.equal(items[0].mediaResolved,false);assert.deepEqual(items[0].media,[]);
  const g=await fixture(t);
  assert.equal((await g.download([...items,{...candidate('456'),selected:false}])).status,'completed');
  assert.deepEqual(g.assets.map(a=>a.slice(0,2)),[[gallery,1],[gallery,2],[gallery,3]]);
  assert.deepEqual(g.documents,['/note/123']);
});
test('retry refreshes the selected detail and preserves only the missing file',async t=>{
  const f=await fixture(t);
  const resumed={...candidate(),mediaResolved:true,media:[{index:2,kind:'image',url:'https://synthetic.invalid/stale.png'}]};
  assert.equal((await f.download([resumed])).status,'completed');
  assert.deepEqual(f.assets,[[gallery,2,image(2).url_list[0]]]);
  assert.equal(f.events.filter(e=>e.type==='receipt').length,1);
});
for(const [scenario,reason] of [['excursion','source_changed'],['verify','challenge'],['login','auth_required'],['rate','rate_limited']])
  test('ordinary list pauses after one receipt on '+scenario,async t=>{
    const f=await fixture(t,{transfer:async({page,count})=>{
      if(count!==1)return;
      if(scenario==='excursion')await page.evaluate(()=>{history.pushState({},'','/note/999');history.back();});
      if(scenario==='verify')await page.evaluate(()=>document.body.append('请完成安全验证'));
      if(scenario==='login')await page.evaluate(()=>document.body.append('请登录后查看'));
      if(scenario==='rate'){
        await page.route('**/*',r=>r.fulfill({status:429,body:'limited'}));
        await page.reload();
      }
    }});
    const result=await f.download([candidate(),candidate('456')]);
    assert.equal(result.reasonCode,reason);
    assert.equal(f.events.filter(e=>e.type==='receipt').length,1);
    assert.equal(f.assets.length,1);assert.deepEqual(f.documents,['/note/123']);
  });
test('restricted private source blocks account lookup and all detail requests',async t=>{
  const f=await fixture(t,{account:true,status:429});
  const result=await f.download([candidate()],{...source,kind:'liked',accountId:owner});
  assert.equal(result.reasonCode,'rate_limited');
  assert.deepEqual(f.documents,['/user/'+owner]);assert.deepEqual(f.assets,[]);
  assert.equal(f.events.some(e=>e.type==='account'),false);
});
for(const query of ['?showTab=like','?showTab=post&showTab=post','?showSubTab=favorite_folder']){
  test('conflicting profile source refuses list '+query,async t=>{
    const f=await fixture(t);
    const result=await scanPage(f.page,{source:{...source,url:source.url+query},emit:f.emit,maxRounds:1,waitMs:0});
    assert.equal(result.reasonCode,'source_changed');assert.equal(f.events.some(e=>e.type==='item'),false);
  });
}
test('uncapped Douyin list can inspect past the first thousand cards',()=>{
  assert.equal(scanBudget({...source,maxItems:0}).maxAnchors,10000);
});

for(const [kind,index,marker,tab] of [['liked',1,'user-like-list','like'],['saved',2,'user-favorite-list','favorite_collection']]){
  test('bound '+kind+' list deduplicates and downloads only one confirmed selection',async t=>{
    const list=tabs(index)+grid.replace('user-post-list',marker);
    const own={...source,kind,accountId:owner,url:source.url+'?showTab='+tab};
    const scan=await fixture(t,{account:true,list});
    const result=await scan.scan(undefined,own);
    assert.equal(result.status,'completed');assert.equal(result.completeness,'partial');
    const items=scan.events.filter(e=>e.type==='item').map(e=>e.item);
    assert.deepEqual(items.map(i=>i.contentId),[gallery,'456']);assert.equal(scan.assets.length,0);
    items[1].selected=false;
    const download=await fixture(t,{account:true,list});
    assert.equal((await download.download(items,own)).status,'completed');
    assert.deepEqual(download.documents,['/user/'+owner,'/note/123']);
    assert.deepEqual(download.events.filter(e=>e.type==='receipt').map(e=>e.receipt.mediaIndex),[1,2,3]);
  });
}
test('a late 429 for the selected detail cannot be lost between two transfers',async t=>{
  const f=await fixture(t,{transfer:async({page,count})=>{
    if(count!==1)return;
    await page.route('**/aweme/**',r=>r.fulfill({status:429,body:'limited'}));
    await page.evaluate(()=>fetch('/aweme/v1/web/aweme/detail/?aweme_id=123').then(r=>r.status));
  }});
  const result=await f.download([candidate(),candidate('456')]);
  assert.equal(result.reasonCode,'rate_limited');
  assert.equal(f.assets.length,1);assert.equal(f.events.filter(e=>e.type==='receipt').length,1);
});
test('a verification barrier on a failed line prevents retrying another line',async t=>{
  const f=await fixture(t,{transfer:async({page,count})=>{
    if(count!==1)return;
    await page.evaluate(()=>document.body.append('请完成安全验证'));
    throw Object.assign(new Error('interrupted'),{httpStatus:404});
  }});
  const body=markup({aweme_id:gallery,video:{play_addr:{url_list:['https://synthetic.invalid/a.mp4','https://synthetic.invalid/b.mp4']}}});
  await f.page.route('**/note/123',r=>r.fulfill({contentType:'text/html',body}));
  const result=await f.download([candidate()]);
  assert.equal(result.reasonCode,'challenge');assert.equal(f.assets.length,1);
});

for(const [kind,index,marker,tab,route] of [
  ['liked',1,'user-like-list','like','favorite'],['saved',2,'user-favorite-list','favorite_collection','listcollection']
]){
  for(const first of ['api','modal','note']){
    test(kind+' upgrades an ID-only preview to a visible gallery without downgrading it: '+first,async t=>{
      const own={...source,kind,accountId:owner,url:source.url+'?showTab='+tab};
      const api='/aweme/v1/web/aweme/'+route+'/?sec_user_id='+owner+'&max_cursor=0';
      const link=first==='api'?'':'<a href="'+(first==='modal'?'/?modal_id=123':'/note/123')+'">first</a>';
      const list=tabs(index)+'<div data-e2e="'+marker+'">'+link+'</div>'+
        (first==='api'?'<script>fetch("'+api+'")</script>':'');
      const f=await fixture(t,{account:true,list});
      await f.page.route('**/aweme/**',r=>r.fulfill({json:{status_code:0,has_more:1,max_cursor:1,
        aweme_list:[{aweme_id:gallery,desc:'synthetic title'}]}}));
      let initial;
      const snapshots=new Map();
      const result=await scanPage(f.page,{source:own,signal:f.signal,maxRounds:4,waitMs:120,emit:async(type,payload)=>{
        if(type!=='item')return;
        const {item}=payload;
        snapshots.set(item.key,item);
        if(initial)return;
        initial=item.sourceUrl;
        await f.page.evaluate(({marker,first,api})=>{
          const root=document.querySelector('[data-e2e="'+marker+'"]');
          root.innerHTML='<a href="/note/123?tracking=private">note</a><p>已经到底了</p>';
          if(first==='note')return fetch(api).then(r=>r.text());
        },{marker,first,api});
      }});
      assert.equal(initial,site+(first==='note'?'/note/123':'/video/123'));
      assert.equal(result.status,'completed');
      assert.equal(snapshots.size,1);
      const [row]=snapshots.values();
      assert.equal(row.sourceUrl,site+'/note/123');
      assert.equal(row.mediaResolved,false);assert.deepEqual(row.media,[]);
      const next=await fixture(t,{account:true,list:tabs(index)+grid.replace('user-post-list',marker)});
      await next.page.route('**/video/123',r=>r.fulfill({contentType:'text/html',
        body:markup({aweme_id:gallery,video:{play_addr:{url_list:['https://synthetic.invalid/one.mp4']}}})}));
      assert.equal((await next.download([row],own)).status,'completed');
      assert.deepEqual(next.documents,['/user/'+owner,'/note/123']);
      assert.deepEqual(next.events.filter(e=>e.type==='receipt').map(e=>e.receipt.mediaIndex),[1,2,3]);
    });
  }
}
