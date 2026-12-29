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
const cid='synthetic',source={platform:'xiaohongshu',kind:'single',url:'https://www.xiaohongshu.com/explore/'+cid};
const image={urlDefault:'https://fixture.invalid/first.jpg'};
const live={urlDefault:'https://fixture.invalid/photo.jpg',live_photo:true,video:{url:'https://fixture.invalid/live.mp4'}};
const video={url:'https://fixture.invalid/main.mp4'};
async function fixture(t,entry){
  const context=await browser.newContext({serviceWorkers:'block'});
  t.after(()=>context.close());
  const page=await context.newPage(),events=[];
  await context.route('**/*',r=>{
    const req=r.request();
    if(req.isNavigationRequest()&&req.url()===source.url)
      return r.fulfill({contentType:'text/html',body:'<body><script>fetch("/api/sns/web/v1/note/feed",{method:"POST"})</script></body>'});
    if(req.method()==='POST'&&req.url().endsWith('/note/feed'))
      return r.fulfill({json:{code:0,success:true,data:{items:[entry]}}});
    return r.abort();
  });
  const emit=async(type,payload)=>events.push({type,...payload});
  const signal=AbortSignal.timeout(8000);
  return {events,context,signal,emit,scan:()=>scanPage(page,{source,emit,signal,maxRounds:2,waitMs:120})};
}
for(const [name,entry,expected] of [
  ['declared video lacks main file',{id:cid,type:'video',note_card:{note_id:cid,image_list:[image]}},null],
  ['video flag overrides conflicting display type',{id:cid,type:'video',note_card:{note_id:cid,type:'normal',image_list:[image]}},null],
  ['outer identity only',{id:cid,note_card:{image_list:[image]}},[[1,'image']]],
  ['nested identity conflicts',{id:'other',note_card:{note_id:cid,image_list:[image]}},null],
  ['outer identity conflicts',{id:cid,note_card:{note_id:'other',image_list:[image]}},null],
  ['video without a duplicate poster',{id:cid,type:'video',note_card:{note_id:cid,video,cover:image,image_list:[image]}},[[2,'video']]],
  ['mixed stills, main video and live pair',{id:cid,note_card:{note_id:cid,video,image_list:[image,live]}},[[1,'image'],[2,'image'],[3,'video'],[203,'video']]],
]){
  test('XHS offline feed keeps envelope: '+name,async t=>{
    const f=await fixture(t,entry),result=await f.scan();
    const items=f.events.filter(e=>e.type==='item').map(e=>e.item);
    if(!expected){
      assert.equal(result.reasonCode,'work_unresolved');
      assert.ok(!items.some(i=>i.mediaResolved));
      if(name.includes('conflicts'))assert.equal(items.length,0);
      return;
    }
    assert.equal(result.completeness,'complete');
    assert.equal(items.length,1);
    assert.deepEqual(items[0].media.map(m=>[m.index,m.kind]),expected);
  });
}

test('XHS mixed note resumes only the failed live companion, then adds caption separately',async t=>{
  const entry={id:cid,type:'video',note_card:{note_id:cid,image_list:[image,live],video}};
  const scan=await fixture(t,entry);
  assert.equal((await scan.scan()).completeness,'complete');
  const row=scan.events.find(e=>e.type==='item').item;
  const media=row.media.map(m=>({...m,url:null}));
  const selected={...row,sourceUrl:source.url+'?xsec_token=synthetic'};
  const transfers=[],captions=[];
  async function pass(mask,caption=false){
    const f=await fixture(t,entry);
    await f.context.route(selected.sourceUrl,route=>{
      const note={noteId:cid,imageList:[image,live],video,title:'synthetic title',desc:'synthetic body'};
      const state={note:{noteDetailMap:{[cid]:{note}}}};
      return route.fulfill({contentType:'text/html',body:'<body><script>window.__INITIAL_STATE__='+JSON.stringify(state)+'</script></body>'});
    });
    const adapter=browserAdapter('xiaohongshu',{open:async()=>f.context,
      download:async({item,asset})=>{
        transfers.push(asset.index);
        if(transfers.length===4)throw new Error('synthetic_failure');
        return {contentKey:item.key,mediaIndex:asset.index,status:'completed'};
      },
      caption:async({title,body})=>{captions.push([title,body]);return 'saved';}});
    const ctx={signal:f.signal,emit:f.emit,request:{operation:'download',source,items:[{...selected,media:mask}],paths:{}}};
    const result=await (caption?adapter.saveCaptions(ctx):adapter.download(ctx));
    return {result,receipts:f.events.filter(e=>e.type==='receipt').map(e=>[e.receipt.mediaIndex,e.receipt.status]),events:f.events};
  }
  const first=await pass(media);
  assert.equal(first.result.status,'failed');
  assert.deepEqual(first.receipts,[[1,'completed'],[2,'completed'],[3,'completed'],[203,'failed']]);
  const second=await pass(media.filter(m=>m.index===203));
  assert.equal(second.result.status,'completed');
  assert.deepEqual(second.receipts,[[203,'completed']]);
  assert.deepEqual(captions,[]);
  const text=await pass([],true);
  assert.equal(text.result.status,'completed');
  assert.deepEqual(text.receipts,[]);
  assert.ok(text.events.some(e=>e.phase==='caption_saved'));
  assert.deepEqual(transfers,[1,2,3,203,203]);
  assert.deepEqual(captions,[['synthetic title','synthetic body']]);
});

for(const [why,query] of [['missing',''],['blank','?xsec_token=%20'],['conflicting','?xsec_token=one&xsec_token=two']]){
  test('XHS '+why+' share cannot start a caption or refresh request',async()=>{
    let opened=0,transfers=0,writes=0;
    const adapter=browserAdapter('xiaohongshu',{
      open:async()=>{opened++;throw Error('unexpected_navigation')},
      download:async()=>{transfers++},caption:async()=>{writes++}});
    const item={contentId:cid,platform:source.platform,sourceUrl:source.url+query,selected:true,mediaResolved:true,media:[]};
    for(const op of ['saveCaptions','download']){
      const events=[];
      const result=await adapter[op]({signal:AbortSignal.timeout(2500),
        request:{operation:'download',source,paths:{},items:[{...item,media:op==='download'?[{index:1,kind:'image',url:null}]:[]}]},
        emit:async(type,p)=>events.push({type,...p})});
      assert.equal(result.status,'needs_action');
      assert.equal(result.reasonCode,'xhs_source_refresh');
      assert.deepEqual(events.map(e=>[e.type,e.code]),[['needs_action','xhs_source_refresh']]);
      assert.doesNotMatch(JSON.stringify(events),/https?:|xsec_token/);
    }
    assert.deepEqual([opened,transfers,writes],[0,0,0]);
  });
}

test('short note links report only the verified blocker, before reading stale content',async()=>{
 const {resolveSource}=await import('../src/shared/source-resolution.mjs');
 const {EventEmitter}=await import('node:events');
 for(const [mode,expected] of [[429,'rate_limited'],[401,'auth_required'],[403,'xhs_access_denied'],
  [404,'work_unavailable'],[503,'xhs_share_network'],['outside','xhs_share_redirect'],['profile','xhs_share_wrong_page'],
  ['missing','work_unavailable'],['timeout','xhs_share_timeout'],['network','xhs_share_network']]){
  const guard=new EventEmitter();
  guard.send=async name=>name==='Page.getFrameTree'?{frameTree:{frame:{id:'root'}}}:null;
  guard.detach=async()=>{};
  const page={context:()=>({newCDPSession:async()=>guard}),
   goto:async()=>{if(['network','timeout'].includes(mode))throw Object.assign(Error('private'),{name:mode==='timeout'?'TimeoutError':'Error'});return {status:()=>typeof mode==='number'?mode:200}},
   url:()=>mode==='outside'?'https://other.invalid/':mode==='profile'?'https://www.xiaohongshu.com/user/profile/fixture':source.url,
   evaluate:async()=>({text:mode==='missing'?'笔记不存在':''})};
  await assert.rejects(resolveSource(page,{...source,url:'https://xhslink.com/o/synthetic'}),e=>e.code===expected&&!/private|https/.test(e.message));
 }
});

for(const [status,reason] of [[401,'auth_required'],[403,'xhs_access_denied'],[429,'rate_limited'],[404,'work_unavailable']]){
  test('restricted note document '+status+' cannot publish stale embedded media',async t=>{
    const f=await fixture(t,{});
    const note={noteId:cid,imageList:[image]};
    const state={note:{noteDetailMap:{[cid]:{note}}}};
    await f.context.pages()[0].route('**/*',r=>r.fulfill({status,contentType:'text/html',
      body:'<script>window.__INITIAL_STATE__='+JSON.stringify(state)+'</script>'}));
    const result=await f.scan();
    assert.equal(result.reasonCode,reason);
    assert.equal(f.events.filter(e=>e.type==='item').length,0);
  });
}

const short='https://xhslink.com/o/synthetic';
const cn='https://www.xiaohongshu.com/discovery/item/'+cid;
const intl='https://www.rednote.com/discovery/item/'+cid;
async function resolveHops(hops,kind='single'){
  const {resolveSource}=await import('../src/shared/source-resolution.mjs');
  const {EventEmitter}=await import('node:events');
  const guard=new EventEmitter(),permitted=[];
  guard.send=async (name,args)=>{
    if(name==='Page.getFrameTree')return {frameTree:{frame:{id:'main'}}};
    if(name==='Fetch.continueRequest')permitted.push(args.requestId);
  };
  guard.detach=async()=>{};
  const page={context:()=>({newCDPSession:async()=>guard}),url:()=>hops.at(-1).url,
    goto:async()=>{
      for(const [i,hop] of hops.entries()){
        const ev={frameId:'main',requestId:String(i),redirectedRequestId:i?String(i-1):undefined,
          request:{method:'GET',url:hop.url},...hop};
        await guard.listeners('Fetch.requestPaused')[0](ev);
        if(!permitted.includes(String(i)))throw Error('refused');
      }
      return {status:()=>200};
    },evaluate:async()=>({text:''})};
  return resolveSource(page,{...source,url:short,kind});
}
const via=(...destinations)=>[short,...destinations].map(url=>({url}));
test('verified XHS short share reaches the same international note and retains the original input for later use',async t=>{
  const final=await resolveHops(via(cn,intl+'?marker=transient'));
  assert.equal(final.url,intl+'?marker=transient');
  const f=await fixture(t,{}),page=f.context.pages()[0];
  const note={noteId:cid,imageList:[image]};
  const state={note:{noteDetailMap:{[cid]:{note}}}};
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<script>window.__INITIAL_STATE__='+JSON.stringify(state)+'</script>'}));
  const result=await scanPage(page,{source:final,emit:f.emit,signal:f.signal,maxRounds:2,waitMs:100});
  assert.equal(result.status,'completed');
  const items=f.events.filter(e=>e.type==='item').map(e=>e.item);
  assert.equal(items.length,1);assert.equal(items[0].sourceUrl,short);
  assert.equal(items[0].media.length,1);assert.doesNotMatch(JSON.stringify(items),/transient/);
});
for(const [label,hops,kind] of [
 ['wrong note',via(cn,intl+'other')],['different domestic note',via(cn,cn+'other')],
 ['foreign host',via(cn,intl.replace('.com','.com.invalid'))],
 ['bare redirection',via(intl)],['not a redirect',[...via(cn),{url:intl,redirectedRequestId:undefined}]],
 ['credentials',via(cn,intl.replace('www.', 'foo@www.'))],['insecure',via(cn,intl.replace('https','http'))],
 ['nonstandard port',via(cn,intl.replace('.com','.com:444'))],
 ['extra path',via(cn,intl+'/x')],['profile scan',via(cn,intl),'profile'],
 ['different target',via(cn,intl,'https://www.rednote.com/explore/other')],
 ['conflicting query',via(cn,intl+'?note_id=other')]
])test('XHS short-share refuses '+label,async()=>{
 await assert.rejects(resolveHops(hops,kind),e=>e.code==='xhs_share_redirect');
});

test('real browser redirect chain binds one note across media refresh and separate caption pass',async t=>{
 const calls=[],copied=[],shared={...source,url:short};
 async function drive(operation,item){
  const f=await fixture(t,{});
  const c=f.context;
  await c.unroute('**/*');
  const wire=await c.newCDPSession(c.pages()[0]);
  const note={noteId:cid,imageList:[image,live],title:'captured title',desc:'captured text'};
  const html='<body><script>window.__INITIAL_STATE__='+JSON.stringify({note:{noteDetailMap:{[cid]:{note}}}})+'</script>';
  const land=intl+'?marker=transient';
  wire.on('Fetch.requestPaused',async e=>{
   const dest=e.request.url===short?cn:e.request.url===cn?land:null;
   await wire.send('Fetch.fulfillRequest',{
    requestId:e.requestId,responseCode:dest?302:e.request.url===land?200:404,
    responseHeaders:dest?[{name:'Location',value:dest}]:[{name:'Content-Type',value:'text/html; charset=utf-8'}],
    body:Buffer.from(e.request.url===land?html:'').toString('base64')
   }).catch(()=>{});
  });
  await wire.send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
  const adapter=browserAdapter('xiaohongshu',{open:async()=>c,
    download:async ({asset,item})=>{calls.push(asset.index);return {contentKey:item.key,mediaIndex:asset.index,status:'completed'};},
    caption:async ({title,body})=>{copied.push([title,body]);return 'saved';}});
  const result=await adapter[operation]({request:{source:shared,operation:operation==='scan'?'scan':'download',items:item?[item]:[],paths:{}},emit:f.emit,signal:f.signal});
  assert.equal(result.status,'completed',result.reasonCode);
  assert.doesNotMatch(JSON.stringify(f.events),/marker=transient/);
  return f.events;
 }
 const events=await drive('scan');
 const row=events.find(e=>e.type==='item').item;
 assert.equal(row.sourceUrl,short);
 const media=row.media.map(asset=>({...asset,url:null}));
 await drive('download',{...row,media,selected:true});
 assert.deepEqual(calls,[1,2,203]);assert.deepEqual(copied,[]);
 await drive('saveCaptions',{...row,media:[],selected:true});
 assert.deepEqual(calls,[1,2,203]);assert.deepEqual(copied,[['captured title','captured text']]);
});

test('XHS short share pins the original domestic profile detail before another hop',async()=>{
 const profile='https://www.xiaohongshu.com/user/profile/someone/';
 await assert.rejects(resolveHops(via(profile+'former',cn,intl)),e=>e.code==='xhs_share_redirect');
 const final=await resolveHops(via(profile+cid,cn,intl));
 assert.equal(final.url,intl);
 await assert.rejects(resolveHops(via(cn,'https://www.rednote.com/user/profile/someone/'+cid)),e=>e.code==='xhs_share_redirect');
});

test('a verified domestic short share without a signed landing keeps the refreshable original input',async()=>{
 const {publicNoteSource,isVerifiedRednote}=await import('../src/shared/xhs-note-route.mjs');
 const domestic=await resolveHops(via(cn));
 assert.equal(publicNoteSource(domestic),short);
 assert.equal(isVerifiedRednote(domestic,new URL(intl)),false);
 const signed=cn+'?xsec_token=synthetic';
 assert.equal(publicNoteSource(await resolveHops(via(signed))),signed);
 assert.equal(publicNoteSource({...domestic}),cn);
});
