import './fixtures/offline-network.mjs';
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {downloadAsset} from '../src/shared/download.mjs';
import {chromium} from 'playwright';
import {kuaishouAdapter} from '../src/adapters/kuaishou.mjs';
import {Controls} from '../src/shared/protocol.mjs';
import {verifiedBrowser,selectBrowser} from '../src/shared/installed-browser.mjs';

const id='SyntheticKs1234',short='https://v.kuaishou.com/synthetic';
const mobile='https://v.m.chenzhongtech.com/fw/photo/'+id+'?photoId='+id+'&tracking=PRIVATE';
const main='https://asset.kwimgs.com/video/movie.mp4?sig=PRIVATE';
const photo={photoType:'VIDEO',photoStatus:0,photoId:'9007199254740993',userEid:'Owner',userId:16,
  share_info:'photoId='+id+'&userId=Owner',mainMvUrls:[{url:main}],coverUrls:[{url:'https://other.kwimgs.com/cover.png'}]};
const owner={profile:{eid:'Owner',user_id:16},userSettingOption:{download_deny:'1',photo_download_deny:'0'}};
function state(){return {settings:{config:{appConfig:{downloadUrl:'https://www.kuaishou.com/app'}}},
  other:{userProfile:{profile:{eid:'Other',user_id:17},userSettingOption:{download_deny:'0',photo_download_deny:'0'}}},
  work:{result:1,photo:structuredClone(photo)},creator:{userProfile:structuredClone(owner)}};}
let browser;
before(async()=>{const {file}=await verifiedBrowser(selectBrowser().file);
  browser=await chromium.launch({executablePath:file,chromiumSandbox:true,headless:true});
});
after(async()=>browser?.close());

async function operate({data=state(),item,control='none',notice='',change,missing=false,save,afterReceipt}={}){
  const ctx=await browser.newContext({acceptDownloads:false,serviceWorkers:'block'});
  const create=ctx.newCDPSession.bind(ctx),events=[],calls=[],pages=[],controls=new Controls();
  const blockedMedia=[];
  const controller=new AbortController();let current;
  ctx.newCDPSession=async page=>{
    current=page;
    const session=await create(page),send=session.send.bind(session),urls=new Map(),media=new Set();
    session.on('Fetch.requestPaused',e=>{urls.set(e.requestId,e.request.url);if(e.resourceType==='Media')media.add(e.requestId)});
    session.send=async(method,params)=>{
      if(method==='Fetch.failRequest'&&media.has(params.requestId))blockedMedia.push(urls.get(params.requestId));
      if(method!=='Fetch.continueRequest')return send(method,params);
      const {requestId}=params,url=urls.get(requestId);
      pages.push(url);
      if(url===short)return send('Fetch.fulfillRequest',{requestId,responseCode:302,responseHeaders:[{name:'Location',value:mobile}],body:''});
      if(url!==mobile)return send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});
      const html='<!doctype html><link rel="icon" href="data:,"><main>'+notice+'</main>'+
        (missing?'':'<script>window.INIT_STATE = '+JSON.stringify(data)+';</script>');
      return send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],body:Buffer.from(html).toString('base64')});
    };
    return session;
  };
  const adapter=kuaishouAdapter({open:async()=>ctx,wait:async()=>{},transfer:async({item,asset})=>{
    calls.push(asset.url);
    if(save)return save({item,asset});
    return {status:'completed',mediaIndex:asset.index,bytes:11009,contentKey:item.key};
  }});
  try{
    const op=item?'download':'scan';
    const result=await adapter[op]({request:{paths:{},source:{platform:'kuaishou',kind:'single',url:short},items:item?[item]:[]},
      controls,allowKuaishouReview:control!=='none',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(6500)]),
      emit:async(type,p)=>{
        events.push({type,...p});
        if(type==='receipt'&&afterReceipt)await afterReceipt(current,p.receipt);
        if(type==='needs_action'&&p.awaitingInput){
          assert.equal(calls.length,0);
          assert.ok(p.inputId);
          assert.equal(p.code,'save_permission_unknown');
          if(change)await current.evaluate(v=>document.body.append(v),change);
          controls.push({command:'continue',inputId:'old'});
          if(control==='cancel'){controller.abort(new Error('stopped'));return;}
          controls.push({command:'continue',inputId:p.inputId});
        }
      }});
    assert.deepEqual(pages,[short,mobile]);
    assert.doesNotMatch(JSON.stringify(events),/PRIVATE|kwimgs|Owner|9007199254740993|Tracking|requiresSaveConfirmation/);
    return {result,events,calls,blockedMedia,item:events.find(e=>e.type==='item')?.item};
  }finally{await ctx.close().catch(()=>{})}
}
const original={platform:'kuaishou',key:'kuaishou:'+id,contentId:id,sourceUrl:'https://www.kuaishou.com/short-video/'+id,
  mediaResolved:true,selected:true,media:[{index:1,kind:'video',extension:'mp4',url:null}]};
test('a gallery cannot automatically load a separate media stream through an opaque URL',async()=>{
  const url='https://example.invalid/soundtrack';
  const r=await operate({data:atlas(),notice:'<audio preload="auto" src="'+url+'"></audio>'});
  assert.equal(r.result.status,'completed');assert.equal(r.calls.length,0);
  assert.ok(r.blockedMedia.includes(url));
});
function atlas(type='VERTICAL_ATLAS'){
  const d=state();
  d.work.photo.photoType=type;
  d.work.photo.ext_params={atlas:{cdn:['cdn.yximgs.com'],list:['/abc/one.webp','/abc/two.webp','/abc/three.webp'],
    size:[[55,88],[66,99],[77,88]],music:'/audio/not-a-photo.mp3',musicCdnList:['other.kwimgs.com']}};
  return d;
}
const pictures=['one','two','three'].map(n=>'https://cdn.yximgs.com/abc/'+n+'.webp');
const action=(i,url=pictures[i-1])=>'<a download data-media-index="'+i+'" href="'+url+'">下载</a>';
const panel=(links,total)=>'<section data-photo-id="'+id+'"'+
  (total?' data-media-count="'+total+'"':'')+'>'+links+'</section>';

for(const [name,links,total] of [
  ['one image declared complete',action(1),1],
  ['one image without a total',action(1)],
  ['one video instead of the atlas',action(1,main),1],
  ['video in the middle',action(1)+action(2,main)+action(3),3],
  ['extra fourth image',action(1)+action(2)+action(3)+action(4,'https://cdn.yximgs.com/abc/four.webp'),4],
  ['swapped picture positions',action(1,pictures[1])+action(2,pictures[0])+action(3),3],
  ['signed link points to another slot',action(1)+action(2,pictures[0]+'?sig=PRIVATE')+action(3),3]
]){
  test('share and page disagree: '+name,async()=>{
    const data=atlas(),notice=panel(links,total);
    const scan=await operate({data,notice});
    assert.equal(scan.result.status,'needs_action');
    assert.equal(scan.result.completeness,'partial');
    assert.equal(scan.item,undefined);
    // A resume mask containing just file 1 must not conceal a conflicting full layout.
    const pending={...original,media:[{index:1,kind:'image',extension:'webp',url:null}]};
    const save=await operate({data,notice,item:pending,control:'confirm'});
    assert.equal(save.result.status,'needs_action');
    assert.deepEqual(save.calls,[]);
    assert.ok(!save.events.some(e=>e.type==='receipt'||e.awaitingInput));
  });
}
test('share and page disagree: a save image cannot replace the single video',async()=>{
  const scan=await operate({notice:panel(action(1),1)});
  assert.equal(scan.result.status,'needs_action');assert.equal(scan.item,undefined);
});
test('share and page agree: use the explicit save links in slot order, also for a single gap',async()=>{
  const data=atlas('HORIZONTAL_ATLAS'),urls=pictures.map(url=>url+'?sig=PRIVATE');
  const notice=panel([3,1,2].map(i=>action(i,urls[i-1])).join(''),3);
  const {item,result}=await operate({data,notice});
  assert.equal(result.completeness,'complete');
  const all=await operate({data,notice,item});
  assert.equal(all.result.status,'completed');assert.deepEqual(all.calls,urls);
  assert.deepEqual(all.events.filter(e=>e.type==='receipt').map(e=>e.receipt.mediaIndex),[1,2,3]);
  const gap=await operate({data,notice,item:{...item,media:[item.media[1]]}});
  assert.deepEqual(gap.calls,[urls[1]]);
  assert.equal(gap.events.find(e=>e.type==='receipt').receipt.mediaIndex,2);
});
test('share and page disagree after the first receipt: stop before a swapped slot',async()=>{
  const data=atlas(),notice=panel(action(1)+action(2)+action(3),3);
  const {item}=await operate({data,notice});
  const save=await operate({data,notice,item,afterReceipt:async(page,r)=>{
    if(r.mediaIndex===1)await page.evaluate(()=>{
      const [,b,c]=document.querySelectorAll('a[download]');
      [b.href,c.href]=[c.href,b.href];
    });
  }});
  assert.equal(save.result.status,'needs_action');
  assert.deepEqual(save.calls,[pictures[0]]);
  assert.deepEqual(save.events.filter(e=>e.type==='receipt').map(e=>e.receipt.mediaIndex),[1]);
});
test('vertical and horizontal shares preserve source positions, request images only, and support selected gaps',async()=>{
  for(const type of ['VERTICAL_ATLAS','HORIZONTAL_ATLAS']){
    const data=atlas(type);
    const {result,item}=await operate({data,control:'confirm'});
    assert.equal(result.status,'completed');
    assert.deepEqual(item.media,[[55,88],[66,99],[77,88]].map(([width,height],i)=>({
      index:i+1,kind:'image',extension:'webp',url:null,width,height
    })));
    const all=await operate({data,item,control:'confirm'});
    assert.equal(all.result.status,'completed');
    assert.equal(all.events.filter(e=>e.awaitingInput).length,1);
    assert.deepEqual(all.calls,['one','two','three'].map(n=>'https://cdn.yximgs.com/abc/'+n+'.webp'));
    const remaining=await operate({data,item:{...item,media:[item.media[1]]},control:'confirm'});
    assert.deepEqual(remaining.calls,[all.calls[1]]);
    const changed=await operate({data,item,control:'confirm',change:'作者不允许下载'});
    assert.deepEqual(changed.calls,[]);assert.equal(changed.result.reasonCode,'save_forbidden');
  }
});
test('an ambiguous atlas never falls back to covers, soundtracks, foreign hosts or a partial set',async()=>{
  for(const patch of [
    a=>a.size.pop(),a=>a.list[0]=null,a=>a.list[0]=a.list[1],a=>a.list[0]='//example.invalid/foreign.webp',
    a=>a.list[1]='/audio.mp3',a=>a.list[0]='/../bad.png',a=>a.list[0]='/bad%2fphoto.jpg',
    a=>a.cdn=['cdn.yximgs.com@other.invalid'],a=>a.list=[],a=>a.total=5,a=>a.list[1]='/cover.jpeg',
    a=>a.list[0]='/artwork/photo.jpg?url=bad',a=>a.list[0]='/bad\\item.webp',a=>a.list[0]='/poster.webp'
  ]){
    const data=atlas();patch(data.work.photo.ext_params.atlas);
    const r=await operate({data,control:'confirm'});
    assert.equal(r.result.status,'needs_action',String(patch));assert.deepEqual(r.calls,[]);
  }
});
test('mobile share uses the public share_info ID and matching author, never numeric internal IDs or app links',async()=>{
  const scan=await operate({control:'confirm'});
  assert.equal(scan.result.status,'completed');
  assert.equal(scan.item.contentId,id);assert.deepEqual(scan.item.media,original.media);
  assert.equal(scan.events.some(e=>e.awaitingInput),false);
  assert.deepEqual(scan.calls,[]);
  const save=await operate({item:scan.item,control:'confirm'});
  assert.equal(save.result.status,'completed');
  assert.equal(save.events.filter(e=>e.awaitingInput).length,1);
  assert.deepEqual(save.calls,[main]);
  assert.equal(save.events.filter(e=>e.type==='receipt').length,1);
});
test('quality selected for preview reaches transfer without exposing signed URLs or reusing a smaller edition',async()=>{
  const data=state();
  const top={url:'https://cdn.kwimgs.com/full.mp4?sig=PRIVATE',width:1080,height:1920,frameRate:30,fileSize:1400000,videoCodec:'hevc'};
  data.work.photo.manifest={adaptationSet:[{representation:[{...top,url:main,width:720,height:1280,fileSize:800000},top]}]};
  const scan=await operate({data,control:'confirm'});
  assert.deepEqual(scan.item.media,[{index:1,kind:'video',extension:'mp4',url:null,width:1080,height:1920,expectedBytes:1400000}]);
  const [choice]=scan.item.media;
  Object.assign(choice,{reuseFrom:'synthetic',reuseSha256:'f'.repeat(64),reuseBytes:800000});
  let delivered;
  const result=await operate({data,item:scan.item,control:'confirm',save:async({asset,item})=>{
    delivered=asset;
    return {status:'completed',mediaIndex:1,contentKey:item.key,bytes:top.fileSize};
  }});
  assert.equal(result.result.status,'completed');
  assert.deepEqual(result.calls,[top.url]);assert.equal(delivered.reuseFrom,undefined);
  assert.equal(delivered.expectedBytes,top.fileSize);
  const revoked=state();revoked.work.photo.manifest=data.work.photo.manifest;
  revoked.work.photo.allowDownload=false;
  assert.deepEqual((await operate({data:revoked,item:scan.item,control:'confirm'})).calls,[]);
});
test('same-work video never transfers on missing confirmation, cancellation or a later on-page ban',async()=>{
  const absent=await operate({item:original});
  assert.equal(absent.result.status,'needs_action');assert.deepEqual(absent.calls,[]);
  await assert.rejects(operate({item:original,control:'cancel'}),/stopped/);
  const denied=await operate({item:original,control:'confirm',change:'作者已关闭下载'});
  assert.equal(denied.result.reasonCode,'save_forbidden');assert.deepEqual(denied.calls,[]);
});
test('a confirmed share publishes a verified local MP4 and reuses a matching file only after review',async t=>{
  const root=await mkdtemp(join(tmpdir(),'umh-ks-share-'));
  t.after(()=>rm(root,{recursive:true,maxRetries:2}));
  const data=await readFile(new URL('./fixtures/synthetic-grid.mp4',import.meta.url));
  let requests=0;
  const save=({item,asset})=>downloadAsset({item,asset,root,signal:AbortSignal.timeout(4000),fetchImpl:async u=>{
    assert.equal(u.href,main); requests++;
    return new Response(data,{headers:{'content-type':'video/mp4','content-length':String(data.length)}});
  }});
  const {item}=await operate({control:'confirm'});
  const first=await operate({item,control:'confirm',save});
  const receipt=first.events.find(e=>e.type==='receipt').receipt;
  assert.equal(first.result.status,'completed');assert.equal(receipt.status,'completed');
  assert.equal(receipt.bytes,data.length);assert.equal(receipt.sha256,createHash('sha256').update(data).digest('hex'));
  assert.deepEqual(await readFile(receipt.filePath),data);
  Object.assign(item.media[0],{reuseFrom:receipt.filePath,reuseBytes:receipt.bytes,reuseSha256:receipt.sha256});
  const again=await operate({item,control:'confirm',save});
  assert.equal(again.events.find(e=>e.type==='receipt').receipt.status,'skipped');
  assert.equal(again.events.filter(e=>e.awaitingInput).length,1);assert.equal(requests,1);
});
test('foreign, conflicting, denied, malformed, or unrelated mobile records cannot authorize a video',async()=>{
  for(const change of [
    d=>d.work.photo.share_info='photoId=Other&userId=Owner',
    d=>d.work.photo.share_info+='&photoId=Other',
    d=>d.work.photo.share_info='photoId='+id+'&userId=Other',
    d=>d.creator.userProfile.profile.user_id=17,
    d=>d.creator.userProfile.userSettingOption.photo_download_deny='1',
    d=>delete d.creator.userProfile.userSettingOption.photo_download_deny,
    d=>d.work.photo.allowDownload=false,
    d=>d.work.photo.photoStatus=2,
    d=>d.work.photo.isPrivate=true,
    d=>d.work.photo.photoType='HORIZONTAL_ATLAS',
    d=>d.work.photo.mainMvUrls=[{url:'https://example.invalid/movie.mp4'}],
    d=>d.work.photo.mainMvUrls=[{url:'https://asset.kwimgs.com/poster.jpg'}],
    d=>d.work.photo.mainMvUrls=[],
    d=>d.extra=structuredClone(d.work),
    d=>d.extra=structuredClone(d.creator)
  ]){
    const data=state();change(data);
    const r=await operate({item:original,control:'confirm',data});
    assert.equal(r.result.status,'needs_action',String(change));assert.deepEqual(r.calls,[]);
    assert.ok(!r.events.some(e=>e.awaitingInput),String(change));
  }
});
