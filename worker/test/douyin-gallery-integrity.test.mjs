import './fixtures/offline-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDouyin,pruneDouyinForBridge} from '../src/shared/normalizers.mjs';
import {importBridge} from '../src/shared/bridge-import.mjs';
import {browserAdapter} from '../src/shared/browser-adapter.mjs';
import {applyMediaSelection} from '../src/shared/selection.mjs';

const work='123456',source={platform:'douyin',kind:'bridge'};
const image=n=>({urlList:['https://p3.douyinpic.com/synthetic-'+n+'.jpg']});
const clip={playAddr:['https://v1.zjcdn.com/synthetic.mp4']};
const detail=images=>({aweme_id:work,images,video:clip});
async function imported(raw){
  const rows=[];
  const bridgePayload={bridgeVersion:'1',platform:'douyin',listKind:'liked',page:{path:'/user/self',tab:'like'},
    items:[{hrefId:work,aweme:pruneDouyinForBridge(raw)}]};
  const result=await importBridge({request:{source,bridgePayload},signal:new AbortController().signal,
    emit:async(type,p)=>{if(type==='item')rows.push(p.item)}});
  assert.equal(result.completeness,'partial');
  assert.equal(rows.length,1);
  return rows[0];
}
async function download(item,failIndex){
  const calls=[],receipts=[];
  const adapter=browserAdapter('douyin',{open:async()=>assert.fail('unexpected browser'),
    download:async({asset})=>{
      calls.push(asset.index);
      if(asset.index===failIndex)throw Error('synthetic failure');
      return {contentKey:item.key,mediaIndex:asset.index,status:'completed',bytes:1};
    }});
  const result=await adapter.download({request:{source,items:[item],paths:{}},signal:new AbortController().signal,
    emit:async(type,p)=>{if(type==='receipt')receipts.push([p.receipt.mediaIndex,p.receipt.status])}});
  return {calls,receipts,result};
}
const photos=n=>Array.from({length:n},(_,i)=>image(i+1));
for(const [label,images] of [
  ['middle null',[image(1),null,image(3)]],
  ['over limit',photos(201)],
  ['all missing with top-level video',[null]],
  ['empty image',[image(1),{},image(3)]],
  ['missing live clip',[{...image(1),video:{}}]]
]){
  test('Douyin bridge never selects a broken gallery: '+label,async()=>{
    const item=await imported(detail(images));
    assert.equal(item.contentId,work);
    assert.equal(item.sourceUrl,'https://www.douyin.com/note/'+work);
    assert.equal(item.mediaResolved,false);
    assert.equal(item.selected,false);
    assert.deepEqual(item.media,[]);
    const retry=await download({...item,selected:true});
    assert.deepEqual(retry.calls,[]);
    assert.deepEqual(retry.receipts,[]);
    assert.equal(retry.result.reasonCode,'bridge_refresh_required');
  });
}
test('ordinary details preserve a missing slot and never fall back to the music video',()=>{
  const item=normalizeDouyin(detail([image(1),null,image(3)]));
  assert.deepEqual(item.media.map(m=>[m.index,m.kind,m.url]),[
    [1,'image',image(1).urlList[0]],[2,'image',null],[3,'image',image(3).urlList[0]]]);
  assert.equal(item.selected,false);
  assert.equal(item.mediaResolved,false);
  const missing=normalizeDouyin(detail([null]));
  assert.equal(missing.mediaResolved,false);
  assert.ok(missing.media.every(m=>m.kind==='image'));
  assert.equal(normalizeDouyin(detail([])).mediaResolved,true);
});
test('oversized detail retains work identity without publishing a truncated selection',()=>{
  const item=normalizeDouyin(detail(photos(201)));
  assert.equal(item.contentId,work);
  assert.equal(item.mediaResolved,false);
  assert.equal(item.selected,false);
  assert.deepEqual(item.media,[]);
});
test('200 stills remain selectable with all original indices',async()=>{
  const item=await imported(detail(photos(200)));
  assert.equal(item.mediaResolved,true);
  assert.equal(item.selected,true);
  assert.deepEqual(item.media.map(a=>a.index),Array.from({length:200},(_,i)=>i+1));
});
test('two stills and one live clip keep their receipt indices, retry only the failed clip',async()=>{
  const raw=detail([{...image(1),video:clip},image(2)]);
  const fresh=await imported(raw);
  assert.deepEqual(fresh.media.map(a=>a.kind),['image','video','image']);
  const first=await download(fresh,2);
  assert.equal(first.result.status,'failed');
  assert.deepEqual(first.receipts,[[1,'completed'],[2,'failed'],[3,'completed']]);
  const retry=await download(applyMediaSelection({...fresh,media:[fresh.media[1]]},normalizeDouyin(raw)));
  assert.deepEqual(retry.calls,[2]);
  assert.deepEqual(retry.receipts,[[2,'completed']]);
  assert.equal(retry.result.status,'completed');
});
