import './fixtures/offline-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {extendBoard} from '../src/shared/xhs-phase1-folder-pages.mjs';

const items=Array.from({length:50},(_,n)=>({contentId:'note_'+(n+1)}));
const first={items,hasMore:true,cursor:'p1'};
const last={items:[...items,{contentId:'note_51'}],hasMore:false,cursor:''};

// One successful request. The board renders in multiple steps.
async function run(states,{cancel,deadline=3000}={}){
  const page=new EventEmitter(),control=new AbortController();
  const request={url:()=> 'https://webapi.rednote.com/api/sns/web/v1/board/note?board_id=board&cursor=p1&num=50',
    method:()=> 'GET', redirectedFrom:()=>null, resourceType:()=> 'fetch',
    serviceWorker:()=>null,frame:()=>page};
  page.mainFrame=()=>page;
  let scrolls=0,reads=0;
  page.evaluate=async()=>{
    assert.equal(++scrolls,1);
    page.emit('request',request);
    page.emit('response',{request:()=>request,status:()=>200,fromServiceWorker:()=>false});
    page.emit('requestfinished',request);
    return true;
  };
  const read=async()=>{
    const state=states[Math.min(reads++,states.length-1)];
    if(cancel===reads)control.abort(new Error('stop scan'));
    return state;
  };
  try{
    return await extendBoard(page,first,{boardId:'board',target:'https://www.xiaohongshu.com/board/board',
      cap:100,deadline:Date.now()+deadline,signal:control.signal,read});
  }finally{assert.deepEqual(page.eventNames(),[]);}
}

for(const [name,partial] of [
  ['cursor before rows',{...last,items}],
  ['rows before cursor',{...first,items:last.items}],
  ['rows before page flag',{...last,hasMore:null}],
])test('XHS waits for the same page to finish updating: '+name,async()=>{
  assert.deepEqual(await run([partial,last]),{snapshot:last,stalled:false});
});
test('an unchanged repeated cursor cannot validate a partial append',async()=>{
  const result=await run([{...first,items:last.items}],{deadline:350});
  assert.deepEqual(result,{snapshot:first,stalled:true});
});
test('a changed prefix while waiting for late rows invalidates the scan',async()=>{
  await assert.rejects(run([{...last,items},{...last,items:[{contentId:'other'},...items]}]),/folder_unverified/);
});
test('cancelling a partially rendered page stops before the next sample',async()=>{
  await assert.rejects(run([{...last,items},last],{cancel:1}),/stop scan/);
});
