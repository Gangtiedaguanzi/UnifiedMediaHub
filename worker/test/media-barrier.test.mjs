import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {downloadAsset} from '../src/shared/download.mjs';
import {browserAdapter} from '../src/shared/browser-adapter.mjs';

const media=index=>({index,kind:'video',extension:'mp4',url:'https://v1.zjcdn.com/test'+index+'.mp4',
  alternates:['https://v2.zjcdn.com/test'+index+'.mp4']});
const item=id=>({platform:'douyin',key:'douyin:'+id,contentId:id,media:[1,2,3].map(media),selected:true,mediaResolved:true});

for(const [status,mime,reason] of [[429,'text/html','rate_limited'],[401,'text/html','auth_required'],
  [200,'text/html; charset=UTF-8','unexpected_html'],[200,'Application/XHTML+XML','unexpected_html'],
  [200,'video/mp4','unexpected_html'],[403,'text/html','unexpected_html'],[503,'text/html','unexpected_html']]){
  test('serial downloads stop before every fallback and later work on '+status+' '+mime,async t=>{
    const root=await mkdtemp(path.join(os.tmpdir(),'umh-media-stop-'));
    t.after(()=>rm(root,{recursive:true,force:true}));
    const attempts=[],events=[];
    const adapter=browserAdapter('douyin',{
      open:async()=>assert.fail('bridge should stay offline'),
      download:async input=>{
        attempts.push([input.item.contentId,input.asset.index]);
        if(attempts.length===1)return {status:'completed',contentKey:input.item.key,mediaIndex:1};
        return downloadAsset({...input,fetchImpl:async()=>new Response('\uFEFF  <!DOCTYPE html><html>PRIVATE_BODY</html>',{status,headers:{'Content-Type':mime}})});
      }
    });
    const result=await adapter.download({request:{source:{platform:'douyin',kind:'bridge'},items:[item('123456789'),item('123456790')],
      paths:{downloadRoot:root}},signal:new AbortController().signal,emit:async(type,value)=>events.push({type,...value})});
    assert.deepEqual(attempts,[['123456789',1],['123456789',2]]);
    assert.equal(result.reasonCode,reason);
    assert.equal(result.status,'needs_action');
    assert.deepEqual(events.filter(e=>e.type==='receipt').map(e=>e.receipt.mediaIndex),[1]);
    assert.doesNotMatch(JSON.stringify(events),/PRIVATE_BODY/);
    assert.equal((await readdir(root,{recursive:true})).some(p=>/\.(part|mp4)$/.test(p)),false);
  });
}
