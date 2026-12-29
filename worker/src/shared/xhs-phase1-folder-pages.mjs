import {bounded,pause} from './source-observation.mjs';
import {XHS_API_ORIGINS} from './browser.mjs';

// Only observe the board's own request on a normal scroll. Never issue a
// request, read a response body, or treat a cursor as proof of completeness.
const fail=code=>{throw Object.assign(new Error(code),{code});};
const usableCursor=value=>typeof value==='string'&&value.length>0&&value.length<=1024&&
  value.trim()===value&&!/[\u0000-\u001f\u007f-\u009f]/.test(value);

function observePage(page,boardId,cursor){
  const observation={request:null,ok:false,invalid:false};
  const request=req=>{
    try{
      const url=new URL(req.url());
      if(url.pathname!=='/api/sns/web/v1/board/note')return;
      const one=name=>url.searchParams.getAll(name).length===1?url.searchParams.get(name):null;
      const size=one('num');
      if(!XHS_API_ORIGINS.includes(url.origin)||observation.request||url.username||url.password||req.method()!=='GET'||req.redirectedFrom()||
         !['xhr','fetch'].includes(req.resourceType())||req.serviceWorker()||req.frame()!==page.mainFrame()||
         one('board_id')!==boardId||one('cursor')!==cursor||!/^[1-9]\d{0,2}$/.test(size)){
        observation.invalid=true;return;
      }
      observation.request=req;
      observation.size=Number(size);
    }catch{observation.invalid=true;}
  };
  const response=res=>{
    if(res.request()!==observation.request)return;
    if(res.status()===429)observation.blocked='rate_limited';
    if(res.status()===401)observation.blocked='auth_required';
    if(res.status()!==200||res.fromServiceWorker())observation.invalid=true;
    else observation.ok=true;
  };
  const failed=req=>{if(req===observation.request)observation.invalid=true;};
  const finished=req=>{if(req===observation.request)observation.finished=true;};
  page.on('request',request);page.on('response',response);page.on('requestfailed',failed);
  page.on('requestfinished',finished);
  observation.release=()=>{
    page.off('request',request);page.off('response',response);page.off('requestfailed',failed);
    page.off('requestfinished',finished);
  };
  return observation;
}

async function nextPage(page,previous,{boardId,target,read,signal,deadline}){
  const probe=observePage(page,boardId,previous.cursor);
  try{
    const same=await bounded(()=>page.evaluate(expected=>{
      if(location.href!==expected)return false;
      window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'});
      return true;
    },target),signal,3000,'folder_unverified');
    if(!same)fail('folder_unverified');
    // Give the ordinary page time to update its board state. A quiet page,
    // blocked request, or response without a matching append is not an end.
    const end=Math.min(deadline,Date.now()+4000);
    while(Date.now()<end){
      await pause(100,signal);
      if(probe.blocked)fail(probe.blocked);
      const next=await read();
      signal.throwIfAborted();
      if(probe.blocked)fail(probe.blocked);
      if(!next||next.items.length<previous.items.length||
         JSON.stringify(next.items.slice(0,previous.items.length))!==JSON.stringify(previous.items))fail('folder_unverified');
      if(probe.invalid)return null;
      const added=next.items.length-previous.items.length;
      if(!added&&next.cursor===previous.cursor&&next.hasMore===previous.hasMore)continue;
      if(!probe.ok||added>probe.size)return null;
      // The page can update rows, cursor and hasMore in separate renders.
      // Keep observing the same request within its existing time budget.
      // A cursor that never advances still cannot validate another page.
      if(!probe.finished||!added||next.hasMore===null||next.cursor===previous.cursor||
         (next.hasMore&&!usableCursor(next.cursor)))continue;
      return next;
    }
    return null;
  }finally{probe.release();}
}

// Preserve the existing default first batch. A larger explicit member limit
// allows further pages of this board only. Directory enumeration is separate.
export async function extendBoard(page,initial,options){
  const {cap,requiredIds,deadline,signal}=options;
  let snapshot=initial;
  const seen=new Set();
  while(snapshot.items.length<cap){
    signal.throwIfAborted();
    if(requiredIds?.length){
      const found=new Set(snapshot.items.map(item=>item.contentId));
      if(requiredIds.every(id=>found.has(id)))break;
    }
    if(snapshot.hasMore!==true)break;
    if(cap<=50||snapshot.truncated||!usableCursor(snapshot.cursor)||seen.size>=50||Date.now()>=deadline)
      return {snapshot,stalled:true};
    seen.add(snapshot.cursor);
    const next=await nextPage(page,snapshot,options);
    if(!next||seen.has(next.cursor)||
       (next.hasMore||next.cursor!=null&&next.cursor!=='')&&!usableCursor(next.cursor))
      return {snapshot,stalled:true};
    snapshot=next;
  }
  return {snapshot,stalled:false};
}
