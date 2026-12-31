import { ActionRequired } from './source-resolution.mjs';
import { classifyBarrier } from './browser.mjs';
import { kuaishouRoute, trustedKuaishouMedia } from './kuaishou-url.mjs';
import {shareMedia} from './kuaishou-share.mjs';
import { bounded, pause } from './source-observation.mjs';

const stop = code => { throw new ActionRequired(code, code); };
const images = new Set(['jpg','jpeg','png','webp','gif']);
const typedFiles = new Map([['video/mp4','mp4'],['video/quicktime','mov'],['video/webm','webm'],
  ['image/jpeg','jpg'],['image/png','png'],['image/webp','webp'],['image/gif','gif']]);
const extensionOf = name => /\.([a-z0-9]+)$/i.exec(name??'')?.[1]?.toLowerCase();

// Runs inside the ordinary document. Separate layout hints from download authority. Never read
// player sources, application state, request payloads, cookies or private interfaces.
function readDocument(id, doc=document) {
  const text = doc.body?.innerText ?? '';
  const result = {
    url:doc.URL, canonical:doc.querySelector('link[rel="canonical"]')?.href,
    title:doc.title?.slice(0,180), preview:doc.querySelector('meta[property="og:image"]')?.content,
    text:text.slice(0,32000), files:[], total:0, loading:!doc.body||doc.readyState==='loading',
    owners:0, buttons:0, menus:0, unbound:0, minimum:0
  };
  result.parsing=result.loading;
  // Only a marker bound to this work can supply a gallery total. Counters in
  // recommendations or the surrounding page are unrelated to the work.
  function bound(element) {
    const ids = [element.getAttribute('data-photo-id'),element.getAttribute('data-work-id')].filter(v=>v!=null);
    if (!ids.includes(id)) return false;
    if (ids.some(value=>value!==id)) result.conflict=true;
    for(let outer=element.parentElement?.closest(marker);outer;outer=outer.parentElement?.closest(marker)){
      if(['data-photo-id','data-work-id'].some(k=>outer.hasAttribute(k)&&outer.getAttribute(k)!==id)){
        result.conflict=true;
        return false;
      }
    }
    return true;
  }
  function observe(element) {
    for (const name of ['data-media-count','data-media-total','data-gallery-count','data-total','aria-setsize']) {
      const raw=element.getAttribute(name);
      if (raw==null) continue;
      if (!/^[1-9]\d{0,2}$/.test(raw) || Number(raw)>200 || (result.total && result.total!==Number(raw)))
        result.incomplete=true;
      else result.total=Number(raw);
    }
    for (const name of ['aria-busy','data-loading']) {
      const raw=element.getAttribute(name);
      if (raw!=null && !/^(?:false|0)$/i.test(raw)) result.loading=true;
    }
  }
  const visible=el=>el.checkVisibility?.({opacityProperty:true,visibilityProperty:true})&&
    !el.closest('[hidden],[inert],[aria-hidden="true"]');
  const disabled=el=>el.getAttribute('aria-disabled')==='true'||el.hasAttribute('disabled')||
    !!el.closest('[aria-disabled="true"],[disabled]');
  const marker='[data-photo-id],[data-work-id]';
  const hints=['data-photoid','data-workid','data-video-id','data-item-id'];
  const alternate=hints.map(key=>'['+key+']').join(',');
  // These hints can prevent a nested card inheriting a different work's
  // authority. They cannot establish ownership, even with an exact match.
  function otherCard(el){
    for(let card=el.closest(alternate);card;card=card.parentElement?.closest(alternate)){
      if(hints.some(key=>card.hasAttribute(key)&&card.getAttribute(key)!==id))return true;
    }
    return false;
  }
  // Observations only. Never pass these candidates to bound(), observe() or files.
  // A rendered player does not imply that frames loaded or that this is the target.
  function renderedView(){
    const view={ksView:'last',ksPlayers:0,ksLoaded:0,ksAreas:0,ksImages:0,ksShares:0,ksOwned:0,ksOther:0,
      ksPhoto:0,ksWork:0,ksCompact:0,ksVideo:0,ksItem:0,ksPermalinks:0,ksCanonical:false,ksText:!!text.trim(),ksHover:false};
    const match=href=>/^https:\/\/www\.kuaishou\.com\/(?:short-video|photo)\/([A-Za-z0-9_-]{1,64})\/?(?:\?[^#]*)?$/.exec(href)?.[1]===id;
    view.ksCanonical=match(result.canonical);
    const regions=new Set(),shares=new Set();
    const area='article,main,[role="main"],[role="article"],'+marker+','+alternate;
    const action='button,[role="button"],[role="menuitem"],a[href],[aria-haspopup],[tabindex="0"]';
    const share=/^(分享|分享作品|分享给朋友|share)$/i;
    const candidates=doc.querySelectorAll(area+','+action+',video,img,[title],[aria-label]');
    for(let i=0;i<Math.min(4000,candidates.length);i++){
      const el=candidates[i];
      const isArea=el.matches(area),isAction=el.matches(action);
      const named=(share.test(el.getAttribute('aria-label')?.trim())||share.test(el.getAttribute('title')?.trim())||
        (isAction&&share.test(el.innerText?.trim())))&&
        (isAction||el.closest(action)||getComputedStyle(el).cursor==='pointer');
      if(!named&&!isArea&&!el.matches('video,img,a[href]'))continue;
      if(!visible(el))continue;
      const rect=el.getBoundingClientRect();
      if(!rect.width||!rect.height||rect.right<=0||rect.bottom<=0||rect.top>=innerHeight||rect.left>=innerWidth)continue;
      const player=el.matches('video');
      const image=el.matches('img')&&rect.width>=120&&rect.height>=120&&el.complete&&el.naturalWidth>0;
      if(player){view.ksPlayers++;if(el.readyState>=2)view.ksLoaded++;}
      if(image)view.ksImages++;
      if(isArea){
        if(el.getAttribute('data-photo-id')===id)view.ksPhoto++;
        if(el.getAttribute('data-work-id')===id)view.ksWork++;
        if(el.getAttribute('data-photoid')===id||el.getAttribute('data-workid')===id)view.ksCompact++;
        if(el.getAttribute('data-video-id')===id)view.ksVideo++;
        if(el.getAttribute('data-item-id')===id)view.ksItem++;
      }
      const permalink=el.matches('a[href]')&&match(el.href);
      if(permalink)view.ksPermalinks++;
      if(player||image||permalink||named||el.matches(marker)){
        const region=el.closest(area);
        if(region&&visible(region))regions.add(region);
      }
      if(named){
        const control=el.closest(action)??el;
        if(shares.has(control))continue;
        shares.add(control);
        if(otherCard(control)){view.ksOther++;continue;}
        const owner=control.closest(marker);
        if(!owner)continue;
        const ids=['data-photo-id','data-work-id'].map(k=>owner.getAttribute(k)).filter(v=>v!=null);
        if(ids.every(v=>v===id))view.ksOwned++;
        else view.ksOther++;
      }
    }
    view.ksShares=shares.size;
    view.ksAreas=regions.size;
    for(const key of Object.keys(view))if(typeof view[key]==='number')view[key]=Math.min(200,view[key]);
    return view;
  }
  if(doc.documentElement&&doc.body)result.view=renderedView();
  if (text.length > 32000) { result.incomplete=true; return result; }
  // A disabled control cannot grant permission, but its accessible name can
  // still explain a denial even when the same menu contains an older link.
  function noteLabel(el) {
    for(const attr of ['aria-label','title']){
      const accessible=el.getAttribute(attr)?.trim();
      if(accessible)result.text+='\n'+accessible.slice(0,160);
    }
    if(result.text.length>64000)result.incomplete=true;
  }
  const saveLabel=/^(下载|保存)(原文件|原图|视频|图片|作品)?(到本地|到相册)?$|^download( original)?$/i;
  const labelOf=el=>el.innerText?.trim()||el.getAttribute('aria-label')?.trim()||'';
  // A tooltip can explain a control, but cannot authorize a new file.
  const saveHint=el=>['aria-label','title'].some(attr=>saveLabel.test(el.getAttribute(attr)?.trim()));
  const accessory=label=>/二维码|分享码|封面|头像|海报|(?:^|[^a-z0-9])(?:qr(?:[ _-]?code)?|cover|poster|avatar)(?![a-z])/i.test(label??'');
  function shareAsset(a){
    if(accessory(a.innerText)||['aria-label','title','download'].some(attr=>accessory(a.getAttribute(attr))))return true;
    // A generic "download" label is common on share artwork. Inspect the path,
    // never use query parameters or a filename to infer permission.
    try{if(accessory(decodeURIComponent(new URL(a.href).pathname)))return true;}catch{return true;}
    for(const img of a.querySelectorAll?.('img[alt]')??[]){
      if(accessory(img.getAttribute('alt')))return true;
    }
    return false;
  }
  // Some menus are placed directly under the document body. Only an explicit
  // one-to-one, currently expanded association can carry the work ID to them.
  // A nearby element, the last hover or a matching filename is not a binding.
  const popupOwners=new Map();
  let triggers;
  function controlOwner(el){
    const direct=el.closest(marker);
    if(direct)return direct;
    const menu=el.closest('[role="menu"][id]');
    if(!menu?.id||!visible(menu)||disabled(menu)||otherCard(menu))return null;
    if(popupOwners.has(menu))return popupOwners.get(menu);
    popupOwners.set(menu,null);
    if(!triggers){
      triggers=new Map();
      const ids=new Set(),duplicates=new Set();
      for(const node of doc.querySelectorAll('[id]')){
        if(ids.has(node.id))duplicates.add(node.id);
        ids.add(node.id);
      }
      for(const node of doc.querySelectorAll('[aria-controls]')){
        for(const key of node.getAttribute('aria-controls').trim().split(/\s+/))
          triggers.set(key,duplicates.has(key)||triggers.has(key)?null:node);
      }
    }
    const trigger=triggers.get(menu.id);
    if(!trigger)return null;
    if(trigger.getAttribute('aria-controls')!==menu.id||trigger.getAttribute('aria-expanded')!=='true'||
      !trigger.matches('button,[role="button"]')||!['menu','true'].includes(trigger.getAttribute('aria-haspopup'))||
      !/^(分享|更多|share|more)$/i.test(labelOf(trigger)||trigger.getAttribute('title')?.trim())||
      !visible(trigger)||disabled(trigger)||otherCard(trigger))return null;
    const owner=trigger.closest(marker);
    if(!owner||!bound(owner))return null;
    observe(menu);
    observe(trigger);
    popupOwners.set(menu,owner);
    return owner;
  }
  for (const owner of doc.querySelectorAll(marker)) {
    if (bound(owner)) {
      observe(owner);
      if(visible(owner))result.owners++;
    }
  }
  // Slots can outlive their download anchors. They set a lower bound only,
  // never a grant or proof that the last visible slot is the last file.
  for(const card of doc.querySelectorAll('[data-media-index],[data-gallery-count],[data-media-count],[data-media-total]')){
    const owner=controlOwner(card);
    if(!owner||!bound(owner)||otherCard(card))continue;
    observe(card);
    const index=card.getAttribute('data-media-index');
    if(index==null)continue;
    if(!/^[1-9]\d{0,2}$/.test(index)||Number(index)>200)result.incomplete=true;
    else result.minimum=Math.max(result.minimum,Number(index));
  }
  // Hints only. A button, a menu or a link outside the work cannot supply a file.
  for(const el of doc.querySelectorAll('button,[role="button"],[role="menuitem"]')){
    if(!visible(el)||el.closest('a[href]'))continue;
    if(otherCard(el))continue;
    const owner=controlOwner(el);
    const label=labelOf(el);
    if(!owner){if(!disabled(el)&&saveLabel.test(label))result.unbound++;continue;}
    if(!bound(owner))continue;
    noteLabel(el);
    if(result.incomplete)break;
    if(disabled(el))continue;
    if(saveLabel.test(label)||saveHint(el)){
      if(el.getAttribute('role')==='menuitem'||el.closest('[role="menu"]'))result.menus++;
      else result.buttons++;
    }else if(/^(分享|更多|share|more)$/i.test(label||el.getAttribute('title')?.trim())&&
        ['menu','true'].includes(el.getAttribute('aria-haspopup')))result.menus++;
  }
  for (const a of doc.querySelectorAll('a[href]')) {
    if(otherCard(a))continue;
    const owner = controlOwner(a);
    if (!owner) {
      if(visible(a)&&!disabled(a)&&(a.hasAttribute('download')||saveLabel.test(labelOf(a)))&&!shareAsset(a))result.unbound++;
      continue;
    }
    if (!bound(owner)) continue;
    observe(owner);
    if (!visible(a)) continue;
    noteLabel(a);
    if(result.incomplete)break;
    if(disabled(a))continue;
    const label=labelOf(a);
    result.text+='\n'+label.slice(0,160);
    if (result.text.length>64000) { result.incomplete=true; break; }
    if(shareAsset(a))continue;
    const saveText=label.replace(/[\r\n]+/g,'').trim();
    if (!a.hasAttribute('download') && !saveLabel.test(saveText)) {
      if(saveHint(a))result.buttons++;
      continue;
    }
    if (owner!==a) observe(a);
    if (result.files.length >= 200 || a.href.length > 8192) { result.incomplete=true; break; }
    let index=a.getAttribute('data-media-index');
    for(let card=a;card&&card!==owner;){
      card=card.parentElement;
      const position=card?.getAttribute('data-media-index');
      if(position==null)continue;
      if(index!=null&&index!==position)result.incomplete=true;
      index=position;
    }
    result.files.push({url:a.href,index,filename:a.getAttribute('download')?.slice(0,255),
      type:a.getAttribute('type')?.trim().toLowerCase()});
  }
  return result;
}

// Never activate a control. Hover just one unambiguous, closed menu belonging
// to the pinned work. A detached target cannot be replaced by a different one.
async function revealMenu(page,id,url,signal){
  const menu=page.getByRole('button',{name:/^(分享|更多|share|more)$/i})
    .and(page.locator('[aria-haspopup="menu"],[aria-haspopup="true"]'));
  const handles=await menu.elementHandles();
  try{
    if(handles.length>32)return false;
    const eligible=handle=>handle.evaluate((el,{id,url})=>{
      const marker='[data-photo-id],[data-work-id]';
      let owner=el.closest(marker);
      if(!owner)return false;
      for(let ancestor=el;ancestor;ancestor=ancestor.parentElement){
        if(['data-photo-id','data-work-id','data-photoid','data-workid','data-video-id','data-item-id']
          .some(k=>ancestor.hasAttribute(k)&&ancestor.getAttribute(k)!==id))return false;
      }
      return document.URL===url&&el.isConnected&&
        el.getAttribute('aria-expanded')!=='true'&&
        !el.closest('a,[hidden],[inert],[disabled],[aria-disabled="true"],[aria-hidden="true"]')&&
        el.checkVisibility({opacityProperty:true,visibilityProperty:true});
    },{id,url});
    let target;
    for(const handle of handles){
      signal.throwIfAborted();
      if(!await eligible(handle))continue;
      if(target)return false;
      target=handle;
    }
    if(!target||!await eligible(target)||signal.aborted||page.url()!==url)return false;
    await target.hover({timeout:500});
    return true;
  }finally{await Promise.all(handles.map(handle=>handle.dispose()));}
}

function pageObservation(doc,checks,start) {
  return {ksPage:doc.parsing?'loading':doc.loading?'busy':'ready',
    ksOwners:Math.min(200,doc.owners),ksLinks:Math.min(200,doc.files.length),
    ksButtons:Math.min(200,doc.buttons),ksMenus:Math.min(200,doc.menus),ksUnbound:Math.min(200,doc.unbound),
    ksChecks:checks,ksElapsedMs:Math.min(60000,Math.floor(performance.now()-start))};
}

// Deliberately private to the guarded navigation. Never accept this host as
// pasted input, a preview source or a file server.
function matchingPhotoId(raw,id,required) {
  const url=new URL(raw);
  const entries=[...url.searchParams].filter(([name])=>name.toLowerCase()==='photoid');
  if(!entries.length)return !required;
  return entries.length===1&&entries[0][0]==='photoId'&&entries[0][1]===id&&
    url.search.slice(1).split('&').includes('photoId='+id);
}
function mobileLanding(raw) {
  if(typeof raw!=='string'||raw.length>8192||/[\s\\#\x00-\x1f\x7f]/.test(raw))return null;
  const path=/^https:\/\/v\.m\.chenzhongtech\.com\/fw\/photo\/([A-Za-z0-9]{15})\?(.+)$/.exec(raw);
  if(!path)return null;
  const id=path[1];
  if(!matchingPhotoId(raw,id,true))return null;
  return {id,url:'https://www.kuaishou.com/short-video/'+id};
}

// An official short-link response may name one alternate document. Never
// build a URL from an ID or carry tracking/credential parameters to that page.
function alternatePage(link,id,direct,usedMobile) {
  if(!link||link.length>512||!/^[A-Za-z0-9]{15}$/.test(id))return;
  const url=/^<([^<>\s,]+)>[ \t]*;[ \t]*rel=(?:"alternate"|alternate)(?:[ \t]*;[ \t]*type="text\/html")?$/i.exec(link)?.[1];
  if(!url)return;
  const route=kuaishouRoute(url);
  if(route?.id===id&&route.url===url&&url!==direct)return url;
  if(!usedMobile&&mobileLanding(url)?.id===id&&new URL(url).search==='?photoId='+id)return url;
}

function permittedItem(doc, id, routeFor, mobile, share) {
  const route = routeFor(doc.url);
  if (doc.conflict || route?.id!==id || (doc.canonical && routeFor(doc.canonical)?.id!==id)) stop('source_changed');
  // Line breaks inside a restriction must not let an older link through.
  const notice=doc.text.replace(/\s+/g,'');
  if (/(?:禁止|未允许|不允许|不支持|无法|不可|未开启|已关闭|关闭了|限制了|不提供)(?:他人|其他人|其他用户|别人)?(?:将作品|该作品|作品|视频|图片)?(?:下载|保存)|(?:下载|保存)(?:权限)?已关闭/.test(notice)||
      /download(?:ing)?\s+(?:is\s+)?(?:disabled|not\s+allowed)/i.test(doc.text))
    stop('save_forbidden');
  if (/请先登录|登录后(?:才可|才能|可)?(?:下载|保存|查看|观看)/.test(notice)) stop('auth_required');
  if (/滑块验证|请完成.{0,24}验证|安全验证/.test(notice)) stop('challenge');
  if (/(?:访问|请求|操作)(?:过于)?频繁/.test(notice)) stop('rate_limited');
  if (/作品(?:已删除|已失效|不存在|已下架)|链接已失效|内容已删除/.test(doc.text)) stop('work_unavailable');
  const barrier = classifyBarrier({text:doc.text});
  if (barrier) stop(barrier==='unavailable'?'work_unavailable':barrier);
  if (/(?:仅支持|仅可|只能|仅限|仅允许)(?:在)?快手(?:App|客户端|应用)(?:内|中)?(?:下载|保存)/i.test(notice)) stop('app_required');
  if(share&&!doc.files.length&&!doc.incomplete&&!doc.loading&&doc.minimum<=share.length&&(!doc.total||doc.total===share.length)){
    if(/仅支持(?:在)?快手(?:App|客户端)/i.test(notice))stop('app_required');
    const first=share[0];
    const size=first.width&&first.height?' · '+first.width+' × '+first.height:'';
    const fps=first.fps?' · '+first.fps+' 帧/秒':'';
    return {platform:'kuaishou',key:'kuaishou:'+id,contentId:id,sourceUrl:route.url,
      title:(first.kind==='image'?'快手图集 · '+share.length+' 张':'快手视频'+size+fps)+' · 下载前需要确认',
      thumbnailUrl:null,mediaResolved:true,media:share,selected:true,requiresSaveConfirmation:true};
  }
  if (!doc.files.length && /(?:打开|在|前往|去|使用)\s*快手\s*(?:App|客户端|应用)\s*(?:内|中)?\s*(?:查看|观看|打开|播放|继续|看)|仅支持(?:在)?快手(?:App|客户端)/i.test(doc.text)) stop('app_required');
  if (doc.incomplete) stop('save_permission_unknown');
  if (doc.loading || !doc.files.length || (doc.total && doc.files.length!==doc.total)) return null;
  const media = doc.files.map(file => {
    if (!trustedKuaishouMedia(file.url)) stop('save_permission_unknown');
    const url = new URL(file.url);
    // A typed download can use an opaque delivery URL. An unsupported path
    // suffix (e.g. a playlist) must never be disguised by the MIME hint.
    const declared=typedFiles.get(file.type);
    const extension = extensionOf(url.pathname) ?? extensionOf(file.filename) ?? declared;
    const kind = images.has(extension) ? 'image' :
      ['mp4','mov','webm'].includes(extension) ? 'video' : null;
    if (!kind||declared&&(images.has(declared)!==(kind==='image'))) stop('media_unsupported');
    // Multiple files require explicit positions. DOM ordering can change between attempts.
    if (file.index==null && doc.files.length===1) return {index:1, kind, extension, url:url.href};
    if (!/^[1-9]\d{0,2}$/.test(file.index)) stop('save_permission_unknown');
    return {index:Number(file.index), kind, extension, url:url.href};
  }).sort((a,b)=>a.index-b.index);
  if (media.some((a,i)=>a.index!==i+1) || new Set(media.map(a=>a.url)).size!==media.length)
    stop('save_permission_unknown');
  if (share) {
    // Compare full lists before applying a resume mask. With no declared
    // total, let the existing bounded wait handle links still being rendered.
    if (!doc.total && media.length<share.length) return null;
    if (media.length!==share.length ||
        media.some((file,i)=>file.index!==share[i].index || file.kind!==share[i].kind))
      stop('media_selection_changed');
    // A save link can have a different host or signature. A match to a
    // different known slot is a veto, never permission to use a share URL.
    if (media.length>1) {
      const slots=new Map(share.map(a=>[new URL(a.url).href,a.index]));
      const paths=share.map(a=>new URL(a.url).pathname);
      const knownPaths=new Set(paths);
      for (const [i,file] of media.entries()) {
        const path=new URL(file.url).pathname;
        if ((slots.has(file.url)&&slots.get(file.url)!==file.index) ||
            (path!==paths[i]&&knownPaths.has(path))) stop('media_selection_changed');
      }
    }
  }
  const preview = trustedKuaishouMedia(doc.preview) && !doc.preview.includes('?') &&
    images.has(extensionOf(new URL(doc.preview).pathname)) ? doc.preview : null;
  return {platform:'kuaishou', key:'kuaishou:'+id, contentId:id, sourceUrl:route.url,
    title:mobile?'':doc.title??'', thumbnailUrl:mobile?null:preview, mediaResolved:true, media, selected:true};
}

const sameMedia = (a,b) => a?.length===b.length && a.every((m,i)=>
  m.index===b[i].index && m.kind===b[i].kind && m.url===b[i].url && m.extension===b[i].extension);

function statusBarrier(status) {
  if (status===429) return 'rate_limited';
  if (status===401) return 'auth_required';
  if (status===403) return 'save_permission_unknown';
  if (status===404 || status===410) return 'work_unavailable';
}

// One monotonic clock per navigation. Only the browser-side correlation table
// uses URLs. No request fields, IDs or raw errors enter the diagnostic collector.
function navigationEvidence(diagnostics, retry) {
  const start=performance.now(), rows=[];
  const elapsed=()=>Math.floor(performance.now()-start);
  let done=false;
  return {
    begin(stage,url) {
      if(!done)rows.push({stage,url,at:elapsed()});
    },
    failed(request) {
      const row=rows.at(-1);
      if(!row || row.status || request.url()!==row.url)return;
      const code=request.failure()?.errorText;
      row.timeout=code==='net::ERR_TIMED_OUT'||code==='net::ERR_CONNECTION_TIMED_OUT';
    },
    browserTimeout() {
      const row=rows.at(-1);
      return !!row?.timeout&&!row.status;
    },
    response(response,committed=false) {
      if(!response||done)return;
      const url=response.url?.();
      const row=committed?rows.at(-1):rows.find(r=>r.url===url&&!r.status);
      if(!row||url&&row.url!==url)return;
      row.status=response.status();
      row.received??=elapsed();
      row.committed=committed;
    },
    confirmedChain(viaMobile=true) {
      return !retry&&rows.length===(viaMobile?3:2)&&rows[0].stage==='short'&&
        (!viaMobile||rows[1].stage==='mobile')&&rows.at(-1).stage==='direct'&&
        rows.slice(0,-1).every(r=>[301,302,303,307,308].includes(r.status))&&!rows.at(-1).status;
    },
    lateDesktop(budget) {
      const last=rows.at(-1);
      return !retry&&last?.stage==='direct'&&rows.length>1&&last.at>=budget/2;
    },
    finish(){
      if(done)return;
      done=true;
      const end=elapsed();
      if(!rows.length)rows.push({stage:retry?'recheck':'before',at:0});
      for(const [i,row] of rows.entries()){
        const until=row.received??rows[i+1]?.at??end;
        diagnostics?.add({ksStage:row.stage,ksStartMs:Math.min(row.at,60000),
          ksWaitMs:Math.min(until-row.at,60000),ksResponse:!!row.status,
          ksCommitted:!!row.committed,ksRecheck:retry,...(row.status?{status:row.status}:{})});
      }
      rows.length=0;
    }
  };
}

export async function observeKuaishou(page, source, expectedId, signal, wait=pause, {diagnostics,navigationMs,confirmDirect}={}) {
  const timeout=Number.isInteger(navigationMs)&&navigationMs>0?Math.min(navigationMs,20000):20000;
  return observeDocument(page,source,expectedId,signal,wait,false,diagnostics,timeout,confirmDirect);
}

async function observeDocument(page, source, expectedId, signal, wait, fromMobile, diagnostics, timeout, confirmDirect, manual=false, reviewDeadline) {
  // Playwright route() alone can miss redirected documents. Intercept each main-frame
  // hop before it is sent, and pin the first direct work ID even for a short share.
  const command=async action=>{
    try{return await bounded(action,signal,3000,'ks_intercept_timeout');}
    catch(error){
      signal?.throwIfAborted();
      stop(error.message==='ks_intercept_timeout'?'ks_intercept_timeout':'ks_intercept_network');
    }
  };
  const guard=await command(()=>page.context().newCDPSession(page));
  const {frameTree}=await command(()=>guard.send('Page.getFrameTree'));
  let evidence,stage='before',finishNavigation,shortRedirect=false,otherResponse=false,blocked;
  const interrupted=new Promise(resolve=>{finishNavigation=resolve;});
  const reviewDue=Symbol('review');
  let deadline,reviewTimer,alternate,shortLink,location,firstTarget,direct;
  function armReview(){
    if(!confirmDirect||reviewTimer||!shortLink||!direct||!firstShortRequest||firstTarget!==location||
       stage!=='direct'||rejected||blocked||mainResponses!==hops-1||!evidence.confirmedChain(mobile))return;
    alternate=alternatePage(shortLink,id,direct,mobile);
    // Production gives the desktop at most 8 of 20 seconds only when a
    // validated alternative is available. Never reset the navigation budget.
    const slice=Math.floor(timeout*0.4);
    if(!alternate||deadline-performance.now()<=slice)return;
    reviewTimer=setTimeout(()=>{
      if(!blocked&&!rejected&&stage==='direct'&&mainResponses===hops-1&&evidence.confirmedChain(mobile))
        finishNavigation(reviewDue);
    },slice);
  }
  const redirect=response=>{
    try {
      const request=response.request();
      if(!request.isNavigationRequest()||request.frame()!==page.mainFrame())return;
      mainResponses++;
      blocked??=statusBarrier(response.status());
      evidence.response(response);
      if(!shortRedirect&&response.url()===source.url&&[301,302,303,307,308].includes(response.status())){
        shortRedirect=true;
        if(stage==='short')stage='redirect';
        const headers=response.headers?.();
        shortLink=headers?.link;
        location=headers?.location;
      }else otherResponse=true;
      armReview();
    } catch { otherResponse=true; }
  };
  let id=expectedId, landed=false, rejected, hops=0, observing=false, share;
  const failed=request=>{
    try {
      if(request.isNavigationRequest()&&request.frame()===page.mainFrame())evidence.failed(request);
    } catch { /* A detached frame provides no reliable navigation evidence. */ }
  };
  let firstShortRequest,mobile=!!(reviewDeadline&&mobileLanding(source.url)),mobileRequest,official,mainResponses=0;
  const routeFor=raw=>{
    const route=kuaishouRoute(raw);
    if(route?.id)return matchingPhotoId(raw,route.id,false)?route:null;
    return mobile?mobileLanding(raw):null;
  };
  const intercept = async ({frameId,requestId,request,redirectedRequestId,resourceType}) => {
    if(resourceType==='Media'){
      await command(()=>guard.send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'})).catch(()=>{});
      return;
    }
    if (frameId===frameTree.frame.id) {
      let route=kuaishouRoute(request.url);
      if(route?.id&&!matchingPhotoId(request.url,route.id,false))route=null;
      if(fromMobile&&route?.short)route=null;
      if(reviewDeadline){
        // Only the exact advertised document is eligible. Reject even a
        // same-work redirect before it can revisit a previous page.
        if(hops!==0||request.url!==source.url||redirectedRequestId)route=null;
        else if(mobile)route=mobileLanding(request.url);
      }
      if(hops===0&&route?.short&&/^https:\/\/v\.kuaishou\.com\//i.test(request.url)&&
          request.url===new URL(source.url).href)firstShortRequest=requestId;
      if(hops===1&&firstShortRequest&&redirectedRequestId===firstShortRequest)firstTarget=request.url;
      if(!route&&hops===1&&!landed&&firstShortRequest&&redirectedRequestId===firstShortRequest){
        route=mobileLanding(request.url);
        mobile=!!route;
        if(mobile)mobileRequest=requestId;
      }
      if (/^https:\/\/www\.kuaishou\.com\/login(?:[/?]|$)/.test(request.url)) rejected='auth_required';
      if(observing)rejected??='source_changed';
      if (++hops>5 || request.method!=='GET' || !route || (landed && route.short) ||
          (route?.id && id && route.id!==id)) rejected??='source_changed';
      if (rejected) {
        await command(()=>guard.send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'})).catch(()=>{});
        finishNavigation(null);
        return;
      }
      if (route.id) { id=route.id; landed=true; }
      stage=route.short?'short':fromMobile?'recheck':mobile&&mobileLanding(request.url)?'mobile':'direct';
      if(hops===3&&mobile&&mobileRequest&&redirectedRequestId===mobileRequest&&stage==='direct')
        official=route.url;
      if(stage==='direct'&&(official||(hops===2&&firstTarget===request.url)))
        direct=route.url;
      evidence?.begin(stage,request.url);
      armReview();
    }
    // Child documents are released once, without changing main-frame identity or stage.
    try{await command(()=>guard.send('Fetch.continueRequest',{requestId}));}
    catch(error){
      rejected??=error instanceof ActionRequired?error.code:'ks_intercept_network';
      finishNavigation(null);
    }
  };
  guard.on('Fetch.requestPaused',intercept);
  await command(()=>guard.send('Network.setBypassServiceWorker',{bypass:true}));
  await command(()=>guard.send('Network.setCacheDisabled',{cacheDisabled:true}));
  const patterns=[{urlPattern:'*',resourceType:'Document',requestStage:'Request'}];
  if(kuaishouRoute(source.url)?.short){
    // A second Playwright route would compete with the guarded document
    // redirects. Block automatic media loads in the same browser session.
    await command(()=>guard.send('Network.setBlockedURLs',{urls:['*.mp4*','*.mp3*','*.m3u8*','*.m4s*','*.aac*','*.webm*']}));
    patterns.push({urlPattern:'*',resourceType:'Media',requestStage:'Request'});
  }
  await command(()=>guard.send('Fetch.enable',{patterns}));
  signal?.throwIfAborted();
  try {
    // A deferred subresource may block DOMContentLoaded indefinitely. Check
    // the committed document response here and require parsed, stable DOM below.
    evidence=navigationEvidence(diagnostics,fromMobile);
    page.on?.('response',redirect);
    page.on?.('requestfailed',failed);
    if(reviewDeadline){
      timeout=Math.floor(reviewDeadline-performance.now());
      if(timeout<=0)stop('ks_manual_timeout');
    }
    deadline=performance.now()+timeout;
    const response=await Promise.race([page.goto(source.url,{waitUntil:'commit',timeout}),interrupted]);
    if(response===reviewDue)throw reviewDue;
    evidence.response(response,true);
    signal?.throwIfAborted();
    if (rejected) stop(rejected);
    const status = response?.status();
    const barrier=blocked??statusBarrier(status);
    if (barrier) stop(barrier);
    if (status!==200) stop(manual?'ks_manual_network':'ks_'+stage+'_network');
    if(!landed||!id||response.url&&routeFor(response.url())?.id!==id)stop('source_changed');
    if(firstShortRequest&&mobileRequest&&stage==='mobile'&&hops===2&&response.text&&
       mobileLanding(response.url())?.id===id&&response.url()===firstTarget){
      const size=Number(response.headers?.()['content-length']??0);
      if(size>=0&&size<=2_000_000){
        const html=await bounded(()=>response.text(),signal,8000,'ks_mobile_timeout');
        if(rejected||page.url()!==firstTarget)stop('source_changed');
        share=shareMedia(html,id);
      }
    }
  } catch(error) {
    signal?.throwIfAborted();
    if (error instanceof ActionRequired) throw error;
    // Only finite internal codes leave the browser. Playwright errors may include
    // the complete navigation URL and must never be emitted or logged here.
    const timedOut=error?.name==='TimeoutError';
    if(blocked)stop(blocked);
    // Chromium can report a transport timeout before the navigation deadline.
    // Classify it without granting another navigation or exposing the raw error.
    if(!rejected&&evidence.browserTimeout())stop('ks_'+(manual?'manual':stage)+'_timeout');
    // Share the existing single confirmation. An alternate replaces the clean
    // desktop retry; neither path can offer another turn.
    const useAlternate=error===reviewDue;
    const target=useAlternate?alternate:timedOut?official:null;
    const verified=()=>!blocked&&!rejected&&mainResponses===(mobile?2:1)&&hops===mainResponses+1&&
      evidence.confirmedChain(mobile);
    if(target&&confirmDirect&&shortRedirect&&verified()&&page.url()==='about:blank'){
      const context=page.context(),pinned=id;
      await command(()=>page.close({runBeforeUnload:false}));
      signal?.throwIfAborted();
      if(!verified()||id!==pinned)
        stop(blocked??rejected??'ks_direct_timeout');
      evidence.finish();
      const remaining=deadline-performance.now();
      if(useAlternate&&remaining<=0)stop('ks_direct_timeout');
      await confirmDirect();
      signal?.throwIfAborted();
      const expires=useAlternate?performance.now()+remaining:undefined;
      const next=await command(()=>context.newPage());
      return observeDocument(next,{...source,url:target},pinned,signal,wait,true,diagnostics,timeout,null,true,expires);
    }
    if(useAlternate)stop(blocked??rejected??'ks_direct_timeout');
    if(!rejected&&timedOut&&evidence.lateDesktop(timeout))stop('ks_chain_timeout');
    // A verified share already supplied a canonical work identity. If *no*
    // mobile document arrived, try that public page once, without the share
    // query. Never retry a response (including 401/403/429), a changed source,
    // or a committed document. Do not reuse a page with navigation in flight.
    if(timedOut&&!fromMobile&&!rejected&&stage==='mobile'&&mobile&&hops===2&&
       shortRedirect&&!otherResponse&&page.url()==='about:blank'){
      const context=page.context(), pinned=id;
      await command(()=>page.close({runBeforeUnload:false}));
      signal?.throwIfAborted();
      if(blocked||rejected||otherResponse||hops!==2||id!==pinned)stop(blocked??rejected??'ks_mobile_timeout');
      evidence.finish();
      const next=await command(()=>context.newPage());
      signal?.throwIfAborted();
      const canonical={...source,url:'https://www.kuaishou.com/short-video/'+pinned};
      return observeDocument(next,canonical,pinned,signal,wait,true,diagnostics,timeout);
    }
    stop(rejected??('ks_'+(manual?'manual':stage)+(timedOut?'_timeout':'_network')));
  } finally {
    clearTimeout(reviewTimer);
    evidence.finish();
    page.off?.('response',redirect);
    page.off?.('requestfailed',failed);
  }
  // The dedicated context owns this CDP session until it closes. Keep the guard
  // installed while the page is open, including between gallery transfers.
  observing=true;
  // Same-document history updates bypass Fetch. A switch and return between
  // two observations must invalidate the earlier work, including during hover.
  page.on?.('framenavigated',frame=>{
    if(frame===page.mainFrame()&&(routeFor(frame.url())?.id!==id||reviewDeadline&&frame.url()!==source.url))
      rejected??='source_changed';
  });
  let confirmed, minimum=0, declaredTotal=0, triedMenu=false, hovered=false;
  async function settle(child) {
    // Recheck immediately before every file. An unchanged, already stable
    // gallery needs only one new observation. Any change restarts the window.
    const start=performance.now();
    let previous=confirmed, matches=confirmed?2:0, delay=250, last, seenLinks=!!confirmed;
    let view,peak;
    function record(){
      if(view){
        // Per-field maxima need not have been present at the same time.
        if(Object.keys(view).some(k=>k!=='ksView'&&peak[k]!==view[k]))diagnostics?.add(peak);
        diagnostics?.add(view);
      }
      diagnostics?.add(last);
    }
    for (let attempt=0;attempt<10;attempt++) {
      if (attempt) await wait(delay,child);
      child.throwIfAborted();
      if (rejected) stop(rejected);
      if (!landed || !id || routeFor(page.url())?.id!==id) stop('source_changed');
      const doc=await page.evaluate(readDocument,id);
      child.throwIfAborted();
      if (rejected || routeFor(page.url())?.id!==id) stop(rejected??'source_changed');
      last=pageObservation(doc,attempt+1,start);
      view=doc.view;
      if(view){
        view.ksHover=hovered;
        peak??={...view,ksView:'peak'};
        for(const [key,value] of Object.entries(view)){
          if(typeof value==='number')peak[key]=Math.max(peak[key],value);
          if(typeof value==='boolean')peak[key]||=value;
        }
      }
      let item;
      try{item=permittedItem(doc,id,routeFor,mobile||fromMobile,share);}
      catch(error){
        // Keep observations for rejected candidates, never continue past a barrier.
        if(error.code==='save_permission_unknown'||error.code==='media_unsupported')record();
        throw error;
      }
      if(doc.total)declaredTotal=doc.total;
      minimum=Math.max(minimum,doc.minimum,doc.total,doc.files.length);
      // Keep the quick three-read path for available links. Spread the same
      // ten reads over a longer window only while waiting for the first link.
      seenLinks ||= doc.files.length>0;
      delay=!seenLinks&&attempt>=2?650:250;
      if (!item || item.media.length<minimum) {
        matches=0;
        previous=undefined;
        if(!seenLinks&&!triedMenu&&!doc.loading&&doc.menus===1&&attempt<7){
          triedMenu=true;
          try{hovered=await revealMenu(page,id,doc.url,child);}
          catch{child.throwIfAborted();} // A detached or obscured target grants nothing.
          child.throwIfAborted();
          if(rejected||page.url()!==doc.url)stop(rejected??'source_changed');
        }
        continue;
      }
      matches=sameMedia(previous,item.media)?matches+1:1;
      previous=item.media;
      if (matches<3) continue;
      if (confirmed && (confirmed.length!==item.media.length ||
          confirmed.some((m,i)=>m.kind!==item.media[i].kind))) throw new Error('media_selection_changed');
      if(!confirmed)record();
      confirmed=item.media;
      return {...item,countVerified:declaredTotal===item.media.length||
        (item.requiresSaveConfirmation===true&&item.media[0].kind==='image')};
    }
    record();
    if(!seenLinks&&last.ksPage==='ready'){
      if(last.ksButtons)stop('ks_button_only');
      if(last.ksMenus)stop('ks_menu_only');
      if(last.ksUnbound)stop('ks_unbound_save');
      if(view?.ksPlayers)stop('ks_player_visible');
      if(view?.ksShares>view?.ksOther)stop('ks_share_visible');
    }
    stop('save_permission_unknown');
  }
  return async () => {
    try { return await bounded(settle,signal,confirmed?3000:6000,'gallery_timeout'); }
    catch(error) {
      signal?.throwIfAborted();
      if (error.message==='gallery_timeout') stop('save_permission_unknown');
      throw error;
    }
  };
}
