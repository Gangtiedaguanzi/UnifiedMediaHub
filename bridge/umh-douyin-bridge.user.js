// ==UserScript==
// @name         统一媒体管理器 · 抖音 Edge 桥接
// @namespace    local.unifiedmediahub.bridge
// @version      0.3.7
// @description  手动读取可见列表并发送到本机统一媒体管理器；不调用平台接口
// @match        https://www.douyin.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_addElement
// @grant        GM_info
// @connect      localhost
// Friend-only and follower-only videos are served only to your own logged-in session; the script fetches those here.
// @connect      douyin.com
// @sandbox      raw
// @noframes
// @run-at       document-start
// @license      GPL-3.0-only
// The manager serves this file on its bridge port, so Tampermonkey can install and update it from there.
// @updateURL    http://localhost:47631/bridge/v1/douyin/umh-douyin-bridge.user.js
// @downloadURL  http://localhost:47631/bridge/v1/douyin/umh-douyin-bridge.user.js
// ==/UserScript==
// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 UnifiedMediaHub contributors. See COPYING.
(function(){
 'use strict';
 // Keep equal to @version above; the manager compares it with the copy it ships.
 const SCRIPT_VERSION='0.3.7';
 // "继续加载" gives up after this many 1.2 s rounds in a row with nothing new (about 15 s).
 const LOAD_PATIENCE=12;
 // Hosts that answer only the viewer's own Douyin session (friend-only / follower-only videos). Keep in step with
 // RESTRICTED_HOSTS in worker/src/shared/bridge-media.mjs.
 const RESTRICTED_HOSTS=['video-web-cn.douyin.com'],RESTRICTED_MAX_BYTES=1024*1024*1024,UPLOAD_CHUNK=4*1024*1024;
 // The video URLs the manager will download for a work that only this Edge session can fetch: the main video
 // of a friend-only work, or the clips of live photos in a picture post (those sit on the same host even when
 // the post is public). Mirrors normalizeDouyin's choices.
 function restrictedMedia(aweme,fields=DOUYIN_BRIDGE_FIELDS){
  const first=(v,depth=0)=>{if(depth>6||v==null)return null;if(typeof v==='string'){try{const u=new URL(v);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?v:null;}catch{return null;}}if(Array.isArray(v)){for(const x of v.slice(0,100)){const u=first(x,depth+1);if(u)return u;}return null;}if(typeof v!=='object')return null;for(const k of fields.url)if(v[k]){const u=first(v[k],depth+1);if(u)return u;}return null;};
  const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
  const pick=v=>object(v)?first(v.playAddr)??first(v.playApi)??first(v.play_addr??v):null;
  const held=u=>{try{return u&&RESTRICTED_HOSTS.includes(new URL(u).hostname)?new URL(u).href:null;}catch{return null;}};
  if(!object(aweme))return [];
  const pictures=Array.isArray(aweme.images)?aweme.images:[];
  // A rejected gallery must not stage an orphan clip or its soundtrack.
  if(pictures.length>200||pictures.some(p=>!object(p)||!first(p)||(object(p.video)&&!pick(p.video))))return [];
  const urls=pictures.length?pictures.map(p=>pick(p.video)):[pick(aweme.video)];
  return [...new Set(urls.map(held).filter(Boolean))];
 }
 function restrictedVideo(aweme,fields=DOUYIN_BRIDGE_FIELDS){return Array.isArray(aweme?.images)&&aweme.images.length?null:restrictedMedia(aweme,fields)[0]??null;}
 // Best-effort early captures, NOT a secrecy boundary in a shared realm.
 const apply=Reflect.apply,stringify=JSON.stringify,encode=TextEncoder.prototype.encode,
  regexTest=RegExp.prototype.test,trim=String.prototype.trim,encoder=new TextEncoder(),tokenPattern=/^[A-Za-z0-9_-]{43}$/;
 const json=value=>apply(stringify,JSON,[value]),byteLength=value=>apply(encode,encoder,[value]).length,
  trimToken=value=>apply(trim,value,[]),validToken=value=>typeof value==='string'&&apply(regexTest,tokenPattern,[value]);
 const getValue=typeof GM_getValue==='function'?GM_getValue:null,sendRequest=typeof GM_xmlhttpRequest==='function'?GM_xmlhttpRequest:null,
  setValue=typeof GM_setValue==='function'?GM_setValue:null;
 const DOUYIN_BRIDGE_FIELDS={"root":["aweme_id","awemeId","desc","create_time","createTime","authorInfo","author","images","video"],"author":["secUid","sec_uid","nickname"],"image":["urlList","url_list","downloadUrlList","download_url_list","src","url","urlDefault","urlPre","video"],"liveVideo":["playAddr","playApi","play_addr","urlList","url_list","downloadUrlList","download_url_list","src","url","urlDefault","urlPre"],"video":["playAddr","playApi","play_addr","cover","urlList","url_list","downloadUrlList","download_url_list","src","url","urlDefault","urlPre"],"url":["urlList","url_list","downloadUrlList","download_url_list","src","url","urlDefault","urlPre"]};
 function pruneDouyinForBridge(raw,spec=DOUYIN_BRIDGE_FIELDS){
 function copy(value,group,depth=0){
  if(value===null||typeof value!=='object')return value;
  if(Array.isArray(value))return value.map(v=>copy(v,group,depth));
  const out={};if(depth>8)return out;
  for(const key of spec[group])if(Object.prototype.hasOwnProperty.call(value,key)){
   const next=group==='root'?(key==='images'?'image':['authorInfo','author'].includes(key)?'author':key==='video'?'video':'url'):group==='image'&&key==='video'?'liveVideo':'url';
   out[key]=copy(value[key],next,depth+1);
  }return out;
 }return copy(raw,'root');
}
 // Data-only MAIN_WORLD reader. It never receives pairing credentials or a
 // network API. Keep it self-contained: the isolated controller injects it.
 function readSnapshot(doc,location,limit,chosenKind,action,fields=DOUYIN_BRIDGE_FIELDS,prune=pruneDouyinForBridge,exclude=[]){
  // exclude: works already sent from this page, so a long list (1000+) can be sent in successive batches.
  const skip=new Set(Array.isArray(exclude)?exclude.filter(x=>typeof x==="string"):[]);
  const win=doc.defaultView,visible=e=>{if(!e?.isConnected||!e.getClientRects().length)return false;for(let p=e;p;p=p.parentElement){const s=win.getComputedStyle(p);if(p.hidden||p.inert||p.getAttribute('aria-hidden')==='true'||s.display==='none'||['hidden','collapse'].includes(s.visibility)||s.opacity==='0')return false;}return true;};
  const url=new URL(location.href);if(url.origin!=='https://www.douyin.com'||!/^\/user\/[A-Za-z0-9_-]{1,200}\/?$/.test(url.pathname))throw new Error('profile_required');
  // 收藏 → 收藏夹 shows the opened folder's works beside the folder column (showSubTab=favorite_folder).
  const tabs=url.searchParams.getAll('showTab'),subtabs=url.searchParams.getAll('showSubTab');
  const folderView=tabs.length===1&&tabs[0]==='favorite_collection'&&subtabs.length===1&&subtabs[0]==='favorite_folder';
  // A folder request must never turn into all saved works or another visible list.
  if(!folderView&&(chosenKind==='saved_folder'||subtabs.includes('favorite_folder')))throw new Error('folder_visible_panel');
  const kinds={like:'liked',favorite_collection:'saved',post:'profile'},detected=folderView?'saved_folder':kinds[url.searchParams.get('showTab')],kind=detected??chosenKind;if(!['liked','saved','profile','saved_folder'].includes(kind))throw new Error('choose_kind');
  const selectors={liked:'[data-e2e="user-like-list"]',saved:'[data-e2e="user-favorite-list"]',profile:'[data-e2e="user-post-list"]'},listSelector=Object.values(selectors).join(',');
  const fiberOf=e=>e?e[Object.getOwnPropertyNames(e).find(k=>k.startsWith('__reactFiber$'))]:undefined;
  const cardSelector='.waterfall-videoCardContainer[href], [href*="/video/"][target=_blank], [href*="/note/"][target=_blank], [href*="/slides/"][target=_blank]';
  const awemeOf=props=>{for(const candidate of [props?.awemeInfo,props?.aweme_info,props?.itemInfo?.awemeInfo])if(candidate&&typeof candidate==='object')return candidate;return null;};
  let list,direct=null,folder=null,folderCards=null,folderTotal=null,extras=[],truncated=false;
  let outsideLinks=0,duplicateLinks=0,scopedSheet=null;
  const workLinks=new WeakMap();
  function linkedWork(card){
   if(!workLinks.has(card))workLinks.set(card,matchLink(card));
   return workLinks.get(card);
  }
  function matchLink(card){
   try{
    const href=new URL(card.getAttribute('href'),url);
    if(href.origin!==url.origin||href.username||href.password)return null;
    const hrefId=href.pathname.match(/^\/(?:video|note|slides)\/(\d{1,32})(?:\/|$)/)?.[1]??(href.searchParams.getAll('modal_id').length===1&&/^\d{1,32}$/.test(href.searchParams.get('modal_id')??'')?href.searchParams.get('modal_id'):null);
    if(!hrefId)return null;
    for(let f=fiberOf(card),i=0;f&&i<20;i++,f=f.return){
     const p=f.memoizedProps;
     for(const a of [p?.awemeInfo,p?.aweme_info,p?.itemInfo?.awemeInfo])if(a&&(a.awemeId??a.aweme_id)===hrefId)return {hrefId,aweme:a};
    }
    return {hrefId};
   }catch{return null;}
  }
  if(kind==='saved_folder'){
   // The folder grid has no known list marker: take the visible work cards and their nearest common container.
   if(!folderView)throw new Error('visible_panel');
   let cards=[...doc.querySelectorAll(cardSelector)].filter(visible);
   if(!cards.length){
    // Cards without links: the outermost visible element whose component carries the work (id from the work itself).
    direct=new Map();let scanned=0;
    for(const e of doc.querySelectorAll('div,li,a,section')){if(++scanned>20000)break;let aweme=null;for(let f=fiberOf(e),d=0;f&&d<8&&!aweme;d++,f=f.return)aweme=awemeOf(f.memoizedProps);const id=aweme?String(aweme.awemeId??aweme.aweme_id??''):'';if(/^\d{1,32}$/.test(id)&&!direct.has(id)&&visible(e))direct.set(id,{card:e,aweme});}
    cards=[...direct.values()].map(x=>x.card);
   }
   if(!cards.length)throw new Error('folder_empty');
   folderCards=cards;list=cards[0];while(list.parentElement&&!cards.every(c=>list.contains(c)))list=list.parentElement;
   // Folder name: the open folder's own component data, else the single visibly selected entry of the folder column.
   const nameKeys=['collects_name','collectsName','collectName','folderName','folder_name'],idKeys=['collects_id_str','collects_id','collectsId','collectId','folderId'];
   const clean=v=>typeof v==='string'&&v.trim()&&v.length<=256&&!/[\u0000-\u001f\u007f]/.test(v)?v.trim():null;
   const info=o=>{if(!o||typeof o!=='object'||Array.isArray(o))return null;for(const k of nameKeys){const title=clean(o[k]);if(title){let id=null;for(const ik of idKeys){const v=o[ik];if(typeof v==='string'&&/^\d{1,24}$/.test(v)||Number.isSafeInteger(v)&&v>0){id=String(v);break;}}return id?{title,id}:{title};}}return null;};
   const fromProps=p=>{const own=info(p);if(own||!p||typeof p!=='object')return own;for(const k of Object.keys(p).slice(0,40)){const r=info(p[k]);if(r)return r;}return null;};
   // A visible link outside the verified folder must not expand the grid to
   // its surrounding page. Accept a unique explicit folder component only.
   const roots=new Map(),visited=new Set();
   for(const c of folderCards){
    for(let el=c.parentElement,depth=0;el&&el!==doc.body&&depth<10;el=el.parentElement,depth++){
     if(el.matches('.parent-route-container,'+listSelector)||visited.has(el))break;
     visited.add(el);
     const meta=info(fiberOf(el)?.memoizedProps?.currentFolder);
     if(meta?.id){roots.set(el,meta);break;}
    }
   }
   if(roots.size>1)throw new Error('visible_panel');
   if(roots.size===1){
    [list,folder]=roots.entries().next().value;
    folderCards=folderCards.filter(c=>list.contains(c)&&!c.closest(listSelector+',aside,nav,[role="navigation"]'));
    if(!folderCards.length)throw new Error('folder_empty');
    if(direct)direct=new Map([...direct].filter(([,entry])=>folderCards.includes(entry.card)));
   }
   for(let f=fiberOf(list),d=0;f&&d<40&&!folder;d++,f=f.return)folder=fromProps(f.memoizedProps);
   // Only extend a linked grid when the component explicitly identifies its
   // folder. Never search neighbouring lists for works to fill a count gap.
   let grid=null;
   for(let el=list,depth=0;el&&el!==doc.body&&depth<6;el=el.parentElement,depth++){
    if(el.matches('.parent-route-container,'+listSelector))break;
    if(el.matches('[href]'))continue;
    let meta;
    for(let f=fiberOf(el),i=0;f&&i<6&&!meta;i++,f=f.return)meta=fromProps(f.memoizedProps);
    if(!meta?.id)continue;
    if(folder?.id&&folder.id!==meta.id)break;
    folder=meta;grid=el;break;
   }
   function collectExtraCards(root,requireMembership){
    let scanned=0;
    for(const el of root.querySelectorAll('div,li,a,section')){
     if(++scanned>20000){truncated=true;break;}
     if(el.closest(listSelector+',aside,nav,[role="navigation"]'))continue;
     const link=el.closest('[href]');
     if(link){
      if(link!==el||el.matches(cardSelector)||!el.matches('a')||
         !/^(?:https:\/\/www\.douyin\.com)?\/(?:video|note|slides)\/\d{1,32}\/?(?:\?[^#]*)?$/.test(el.getAttribute('href')))continue;
     }else if(el.querySelector('[href]'))continue;
     let aweme=null,foreign=false,member=false;
     for(let f=fiberOf(el),d=0;f&&d<8;d++,f=f.return){
      const props=f.memoizedProps,own=fromProps(props);
      if(own?.id&&own.id!==folder.id){foreign=true;break;}
      if(info(props?.currentFolder)?.id===folder.id)member=true;
      aweme??=awemeOf(props);
     }
     const hrefId=aweme?.awemeId??aweme?.aweme_id;
     if(foreign||(requireMembership&&!member)||typeof hrefId!=='string'||!/^\d{1,32}$/.test(hrefId)||!visible(el))continue;
     if(link&&linkedWork(el)?.hrefId!==hrefId)continue;
     extras.push({card:el,hrefId,aweme});
    }
   }
   if(grid&&!direct){list=grid;collectExtraCards(grid,false);}
   {
    const marked=e=>{for(let n=e,d=0;n&&d<4;d++,n=n.parentElement)if(n.getAttribute?.('aria-selected')==='true'||n.getAttribute?.('aria-current')||/(^|[\s_-])(active|selected|checked|current)([\s_-]|$)/i.test(typeof n.className==='string'?n.className:''))return true;return false;};
    const found=new Map(),totals=new Map(),activeIds=new Set();let scanned=0;
    for(const e of doc.querySelectorAll('div,li,a')){if(++scanned>20000)break;if(e.closest(cardSelector))continue;let r=null,selected=false,exact=false,total;for(let f=fiberOf(e),d=0;f&&d<6&&!r;d++,f=f.return){const p=f.memoizedProps;
      // Observed Douyin folder entry: {id:'<digits>', name, active:boolean, total}; active marks the open folder.
      const entry=p&&typeof p.active==='boolean'&&typeof p.id==='string'&&/^\d{1,24}$/.test(p.id)&&clean(p.name)?{title:clean(p.name),id:p.id}:null;
      r=entry??fromProps(p);if(r){exact=!!entry;if(entry&&p.active)total=p.total;selected=entry?p.active===true:!!(p&&(p.isSelected||p.selected||p.active||p.isActive||p.checked||p.isCurrent));}}
     if(r&&visible(e)){const mark=selected||!exact&&marked(e),key=r.id??r.title,prior=found.get(key);if(exact&&mark)activeIds.add(key);if(exact&&mark&&Number.isSafeInteger(total)&&total>=0&&total<=1000000)totals.set(key,totals.has(key)&&totals.get(key)!==total?null:total);if(!prior)found.set(key,{...r,selected:mark});else if(mark)prior.selected=true;}}
    if(activeIds.size>1||activeIds.size&&folder?.id&&!activeIds.has(folder.id))throw new Error('folder_visible_panel');
    const chosen=[...found.values()].filter(x=>x.selected);if(!folder&&chosen.length===1)folder=chosen[0].id?{title:chosen[0].title,id:chosen[0].id}:{title:chosen[0].title};
    if(scanned<=20000&&chosen.length===1&&folder?.id&&chosen[0].id===folder.id)folderTotal=totals.get(folder.id)??null;
    // Some layouts expose the active folder only in the left column.
    // Keep every link inside the works pane, including unresolved ones.
    if(!grid&&!direct&&scanned<=20000&&activeIds.size===1&&activeIds.has(folder?.id)){
     const anchors=folderCards.filter(c=>linkedWork(c)?.aweme);
     if(anchors.length>=2){
      let common=anchors[0];
      while(common.parentElement&&!anchors.every(c=>common.contains(c)))common=common.parentElement;
      for(let p=common;p&&p!==doc.body&&!p.matches('.parent-route-container,'+listSelector+',aside,nav,[role="navigation"]');p=p.parentElement){
       if(!/(auto|scroll)/.test(win.getComputedStyle(p).overflowY)||p.scrollHeight<=p.clientHeight+20)continue;
       const inside=folderCards.filter(c=>p.contains(c));
       outsideLinks=folderCards.length-inside.length;
       folderCards=inside;list=p;scopedSheet=p;break;
      }
      // Older layouts share one route scroller with the left column. Use
      // the repeated work rows as the boundary, never the entire route.
      const route=common.closest('.parent-route-container');
      if(!scopedSheet&&route&&route!==common&&!common.closest(listSelector+',aside,nav,[role="navigation"]')&&
         /auto|scroll/.test(win.getComputedStyle(route).overflowY)&&route.scrollHeight>route.clientHeight+20&&
         [...common.children].filter(row=>anchors.some(a=>row.contains(a))).length>=2){
       const inside=folderCards.filter(c=>common.contains(c));
       outsideLinks=folderCards.length-inside.length;
       folderCards=inside;list=common;scopedSheet=common;
      }
      // Without a named grid, a neighbouring card must prove membership
      // in the selected folder itself. Never expand to the whole scroller.
      if(scopedSheet&&scopedSheet.contains(common)&&!common.matches('.parent-route-container')&&
         new Set(anchors.map(a=>linkedWork(a).hrefId)).size>=2)collectExtraCards(common,true);
     }
    }
    if(!direct){
     const linkedIds=new Set();
     for(const card of folderCards){
      const id=linkedWork(card)?.hrefId;if(!id)continue;
      if(linkedIds.has(id))duplicateLinks++;
      linkedIds.add(id);
     }
    }
   }
  }else{const lists=[...doc.querySelectorAll(selectors[kind])].filter(e=>visible(e)&&(kind!=='profile'||!e.closest(selectors.saved)));if(lists.length!==1)throw new Error('visible_panel');list=lists[0];}
  const items=[],seen=new Set(),unresolved=new Set();let payloadBytes=0,limitedBySize=false,limitedByCount=false;limit=Number.isInteger(limit)?Math.min(1000,Math.max(1,limit)):20;
  const entries=direct?[...direct.entries()].map(([hrefId,x])=>({card:x.card,hrefId,aweme:x.aweme})):(folderCards??[...list.querySelectorAll(cardSelector)]).map(card=>({card}));
  if(extras.length){
   entries.push(...extras);
   entries.sort((a,b)=>a.card===b.card?0:a.card.compareDocumentPosition(b.card)&4?-1:1);
  }
  for(const {card,hrefId:knownId,aweme:knownAweme} of entries){
   if(!visible(card))continue;try{let hrefId=knownId,aweme=knownAweme;
    if(!hrefId){const linked=linkedWork(card);if(!linked)continue;({hrefId,aweme}=linked);}
    if(seen.has(hrefId)||skip.has(hrefId))continue;
    if(!aweme){unresolved.add(hrefId);continue;}
    unresolved.delete(hrefId);
    // A folder's last batch may be exactly full. Look for one more distinct work
    // before declaring a count limit, without serializing that extra work.
    if(items.length>=limit){limitedByCount=true;break;}
    const raw=JSON.stringify(prune(aweme,fields)),rawBytes=new TextEncoder().encode(raw).length,entry=rawBytes>256*1024?{hrefId,oversized:true}:{hrefId,aweme:JSON.parse(raw)},bytes=new TextEncoder().encode(JSON.stringify(entry)).length;if(payloadBytes+bytes+96>8*1024*1024-4096){limitedBySize=true;break;}payloadBytes+=bytes+96;items.push(entry);seen.add(hrefId);if(items.length>=limit&&kind!=='saved_folder')break;
   }catch{truncated=true;}
  }
  const result={bridgeVersion:'1',platform:'douyin',listKind:kind,page:{path:url.pathname,tab:{liked:'like',saved:'favorite_collection',profile:'post',saved_folder:'favorite_folder'}[kind]},items};
  if(folder)result.folder=folder;
  // The live page has no reliable viewer store. Always omit viewer; never
  // infer login identity from profile owner or card authors.
  const ownerId=url.pathname.match(/^\/user\/([^/]+)/)?.[1];if(ownerId&&ownerId!=='self')result.owner={secUid:ownerId,nickname:''};
  const route=list.closest('.parent-route-container');
  // A folder may scroll separately. Check the footer against the same viewport.
  let scroller=null;
  if(kind==='saved_folder')for(let n=list;n&&n!==doc.body&&!scroller;n=n.parentElement){
   if(/(auto|scroll)/.test(win.getComputedStyle(n).overflowY)&&n.scrollHeight>n.clientHeight+20)scroller=n;
  }
  scroller??=route??(kind==='saved_folder'?doc.scrollingElement:null);
  // Only accept a visible footer outside work cards, never a caption or a hidden tab.
  const endPattern=/^(?:(?:暂时)?没有更多(?:作品|内容)?|已经到底)[了啦]?[~～!！。.…]*$/;
  const cards=new Set(entries.map(x=>x.card));
  function footerText(node){
   if(!endPattern.test(node.textContent.trim()))return false;
   const el=node.parentElement;
   if(!el||!visible(el)||el.closest('a,button,script,style,template'))return false;
   const rect=el.getBoundingClientRect();
   const pane=scroller?.getBoundingClientRect();
   if(rect.top>=win.innerHeight||rect.bottom<0||
      (pane?.height>0&&(rect.top>=pane.bottom||rect.bottom<=pane.top)))return false;
   for(let p=el;p;p=p.parentElement){
    if(cards.has(p)||p!==list&&p.matches(listSelector)&&!p.contains(list))return false;
    if(p===list||p===route)break;
   }
   return true;
  }
  function hasFooter(root){
   const walker=doc.createTreeWalker(root,4); // SHOW_TEXT
   for(let node=walker.nextNode();node;node=walker.nextNode())if(footerText(node))return true;
   return false;
  }
  let end=hasFooter(list);
  if(!end&&scopedSheet){
   const next=list.nextElementSibling;
   const excluded=listSelector+',a,button,nav,aside,[role="navigation"],[role="button"]';
   if(next&&visible(next)&&!next.matches(excluded)&&!next.querySelector(excluded)&&
      endPattern.test(next.textContent.trim())&&hasFooter(next))end=true;
  }
  // At most two parents, at most50 sibling elements per level, never another
  // list's text or the whole document. Footer markers can sit beside the list.
  for(let branch=list,depth=0;!scopedSheet&&!end&&branch.parentElement&&depth<2;depth++){const parent=branch.parentElement;for(const node of parent.childNodes){if(node.nodeType===3&&footerText(node))end=true;}for(const sibling of [...parent.children].slice(0,50))if(sibling!==branch&&!sibling.matches(listSelector)&&!sibling.querySelector(listSelector)&&visible(sibling)&&hasFooter(sibling))end=true;if(parent===route)break;branch=parent;}
  if(action==='scroll'){
   if(!scroller)throw new Error('scroll_container');
   scroller.scrollBy({top:Math.max(1,scroller.clientHeight*0.8),behavior:'auto'});
  }
  return {payload:result,pageKey:url.origin+url.pathname+'|'+url.searchParams.get('showTab')+'|'+kind+(kind==='saved_folder'?'|'+(folder?.id??folder?.title??''):''),
   folderTotal,duplicateLinks,outsideLinks,footerReached:end,end:end&&(folderTotal==null||folderTotal===seen.size+skip.size)&&!truncated&&!limitedBySize&&items.length<limit&&unresolved.size===0,
   folderReadThrough:kind==='saved_folder'&&end&&!truncated&&!limitedByCount&&!limitedBySize&&!unresolved.size,
   unresolvedCount:unresolved.size,limitedBySize};
 }
 // This display-only cross-check never generates works or enters the payload.
 function folderCheck(snapshot,batch,sent){
  const total=snapshot.folderTotal;
  if(snapshot.payload.listKind!=='saved_folder'||!snapshot.payload.folder?.id||
     !Number.isSafeInteger(total)||total<0||total>1000000)return null;
  const observed=new Set([...sent,...batch.items.keys()]).size;
  return {total,observed,difference:total-observed};
 }
 function folderMessage(check,finished){
  if(!check)return '';
  return ' · 收藏夹标数 '+check.total+'，累计识别去重 '+check.observed+' 条'+
   (!finished?'':check.difference?'，相差 '+Math.abs(check.difference)+' 条，原因未确认。':'，仅供数量核对。');
 }
 function newBatch(){return {items:new Map(),sizes:new Map(),bytes:0,limited:false};}
 function mergeBatch(batch,items,limit){for(const item of items){if(batch.items.size>=limit&&!batch.items.has(item.hrefId))continue;const bytes=new TextEncoder().encode(JSON.stringify(item)).length,prior=batch.sizes.get(item.hrefId)??0;if(batch.bytes-prior+bytes>8*1024*1024-4096){batch.limited=true;break;}batch.items.set(item.hrefId,item);batch.sizes.set(item.hrefId,bytes);batch.bytes+=bytes-prior;}return batch;}
 const canPair=info=>['raw','js','dom'].includes(info?.sandboxMode);
 // CommonJS is for local synthetic tests only; no runtime globals/export API.
 if(typeof module==='object'&&module.exports){module.exports={scriptVersion:SCRIPT_VERSION,restrictedVideo,restrictedMedia,readSnapshot:(...args)=>readSnapshot(...args).payload,readPage:readSnapshot,canPair,newBatch,mergeBatch,folderCheck,douyinFields:DOUYIN_BRIDGE_FIELDS,pruneDouyin:pruneDouyinForBridge};return;}
 if(typeof GM_info==='undefined'||!canPair(GM_info)){
  if(typeof GM_registerMenuCommand==='function')GM_registerMenuCommand('桥接不可用：未识别脚本运行环境',()=>alert('未识别脚本运行环境，未读取配对信息。请确认脚本已正确安装。'));return;
 }
 function createUi(){
 let batch=newBatch(),cached=batch.items,pageKey=null,busy=false;const sent=new Set();
 const button=document.createElement('button');button.textContent='发送到统一媒体管理器';button.style.cssText='position:fixed;right:22px;bottom:24px;z-index:2147483646;padding:12px;background:#167b87;color:white;border:0;border-radius:7px;cursor:pointer';document.body.append(button);
 const shell=document.createElement('div');shell.style.cssText='position:fixed;right:22px;bottom:76px;z-index:2147483646;width:325px;background:white;color:#18323d;padding:16px;border:1px solid #a8babd;border-radius:8px;display:none;font:14px sans-serif';
 const shadow=shell.attachShadow({mode:'closed'});document.body.append(shell);
 const title=document.createElement('strong');title.textContent='Edge 桥接 · 手动发送';shadow.append(title);
 const status=document.createElement('p');status.textContent='先打开喜欢、收藏、收藏夹或作者作品页。';shadow.append(status);
 const kind=document.createElement('select');for(const [value,label]of [['','请确认列表类型'],['liked','我的喜欢'],['saved','全部收藏'],['saved_folder','收藏夹（当前打开的）'],['profile','作者作品']]){const option=document.createElement('option');option.value=value;option.textContent=label;kind.append(option);}shadow.append(kind);
 const limit=document.createElement('input');limit.type='number';limit.min='1';limit.max='1000';limit.value='20';limit.style.cssText='width:65px;margin:10px';limit.setAttribute('aria-label','本批条数上限');shadow.append(limit);
 const count=()=>{const n=Number(limit.value);if(!Number.isInteger(n)||n<1||n>1000)throw new Error('limit');return n;};
 const names={liked:'我的喜欢',saved:'全部收藏',saved_folder:'收藏夹',profile:'作者作品'};
 function showError(error){status.textContent=({profile_required:'请打开一个抖音用户主页。',choose_kind:'请先确认列表类型。',folder_visible_panel:'未确认当前收藏夹，已停止。请在个人主页的收藏夹中点开目标文件夹，等右侧作品显示后再读取。若要读取其他列表，请先更改列表类型。',visible_panel:'没有找到当前列表，请手动打开喜欢、收藏、收藏夹或作品列表。',folder_empty:'收藏夹里没有找到可读取的作品，请确认右侧已显示该收藏夹的作品后重新读取。',scroll_container:'未找到列表滚动容器，请手动滚动后重新读取。',limit:'条数应为1–1000。',page_changed:'页面或标签已变化，已清空本批，请重新读取。',too_large:'本批超过8 MiB，请减小条数分批发送。',reader_timeout:'页面读取超时，请确认当前页面可见；没有发送。'}[error?.message]??'操作未完成，请检查管理器总开关、桥接端口和配对信息。');}
 function read(action){if(GM_info.sandboxMode!=='dom')return Promise.resolve(readSnapshot(document,location,count(),kind.value,action,DOUYIN_BRIDGE_FIELDS,pruneDouyinForBridge,[...sent]));return new Promise((resolve,reject)=>{const nonce=crypto.randomUUID();let node;const timer=setTimeout(()=>finish(new Error('reader_timeout')),3000);function finish(error,value){clearTimeout(timer);window.removeEventListener('message',receive);node?.remove();error?reject(error):resolve(value);}function receive(event){if(event.source!==window||event.origin!==location.origin||event.data?.type!=='umh-bridge-snapshot'||event.data.nonce!==nonce)return;const value=event.data;if(value.error)return finish(new Error(value.error));try{if(byteLength(json(value.snapshot))>8*1024*1024)return finish(new Error('too_large'));finish(null,value.snapshot);}catch{finish(new Error('reader_timeout'));}}window.addEventListener('message',receive);try{node=GM_addElement('script',{textContent:`(()=>{try{const snapshot=(${readSnapshot.toString()})(document,location,${count()},${json(kind.value)},${json(action)},${json(DOUYIN_BRIDGE_FIELDS)},${pruneDouyinForBridge.toString()},${json([...sent])});window.postMessage({type:'umh-bridge-snapshot',nonce:${json(nonce)},snapshot},location.origin);}catch(e){window.postMessage({type:'umh-bridge-snapshot',nonce:${json(nonce)},error:['profile_required','choose_kind','visible_panel','folder_visible_panel','folder_empty','scroll_container'].includes(e.message)?e.message:'reader_timeout'},location.origin);}})();`});if(!node)finish(new Error('reader_timeout'));}catch(e){finish(e);}});}
 async function collect(action){
  const snapshot=await read(action);
  if(pageKey&&pageKey!==snapshot.pageKey){batch=newBatch();cached=batch.items;sent.clear();pageKey=snapshot.pageKey;throw new Error('page_changed');}
  pageKey=snapshot.pageKey;kind.value=snapshot.payload.listKind;
  mergeBatch(batch,snapshot.payload.items,count());if(snapshot.limitedBySize)batch.limited=true;
  // The cache can include cards scrolled offscreen or a batch from a higher limit.
  snapshot.folderChecked=snapshot.folderReadThrough&&!batch.limited&&cached.size<=count()&&
   snapshot.payload.items.every(item=>cached.has(item.hrefId));
  status.textContent=`${snapshot.payload.listKind==='saved_folder'?'收藏夹「'+(snapshot.payload.folder?.title??'未识别名称')+'」':names[kind.value]} · 本批已识别 ${cached.size} 条（本批上限 ${count()}）`+([...cached.values()].some(x=>x.oversized)?` · 已跳过 ${[...cached.values()].filter(x=>x.oversized).length} 个过大作品（发送占位，不用后续作品顶替）`:'')+(batch.limited?' · 本批数据达到上限，请先发送或清空后分批':'')
    +(snapshot.unresolvedCount?' · 当前页还有 '+snapshot.unresolvedCount+' 条未识别，可等页面加载后重新读取':'')
    +(snapshot.duplicateLinks?' · 当前作品区重复链接 '+snapshot.duplicateLinks+' 个，已去重':'')
   +(snapshot.outsideLinks?' · 作品区外 '+snapshot.outsideLinks+' 个链接未计入':'')
   +folderMessage(folderCheck(snapshot,batch,sent),snapshot.folderChecked&&!cached.size);
  return snapshot;
 }
 function gm(options){return new Promise((resolve,reject)=>sendRequest({...options,onload:resolve,onerror:()=>reject(new Error('send')),ontimeout:()=>reject(new Error('send'))}));}
 async function sha256Hex(text){const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');}
 // Friend-only / follower-only videos: fetched here with this Edge session, then handed to the manager in chunks.
 function completeResponse(got,size){
  // A partial range can have a valid MP4 header. Never stage it as a whole video.
  const headers=String(got.responseHeaders??'').split(/\r?\n/);
  const lengths=headers.filter(h=>/^content-length\s*:/i.test(h));
  if(lengths.length){
   const length=lengths.length===1&&/^content-length\s*:\s*(\d+)\s*$/i.exec(lengths[0]);
   if(!length||Number(length[1])!==size)return false;
  }
  const ranges=headers.filter(h=>/^content-range\s*:/i.test(h));
  if(!ranges.length)return got.status===200;
  const match=ranges.length===1&&/^content-range\s*:\s*bytes\s+0-(\d+)\/(\d+)\s*$/i.exec(ranges[0]);
  return got.status===206&&!!match&&Number(match[1])===size-1&&Number(match[2])===size;
 }
 async function sendRestricted(items,token,port){
  const works=items.flatMap(x=>x.aweme?restrictedMedia(x.aweme).map(url=>({id:x.hrefId,url})):[]);if(!works.length)return;
  const base=status.textContent;let done=0,failed=0;
  for(const [i,work] of works.entries()){
   status.textContent=base+' · 受限视频（仅朋友或粉丝可见的视频、实况图里的短视频）：正在传送 '+(i+1)+'/'+works.length+'…';
   try{
    const got=await gm({method:'GET',url:work.url,responseType:'arraybuffer',headers:{Referer:'https://www.douyin.com/'},timeout:600000});
    const bytes=got.response,size=typeof bytes?.byteLength==='number'?bytes.byteLength:0;if(size<1||size>RESTRICTED_MAX_BYTES||!completeResponse(got,size))throw new Error('fetch');
    const hash=await sha256Hex(work.url);
    for(let offset=0;offset<size;offset+=UPLOAD_CHUNK){
     const sent=await gm({method:'POST',url:'http://localhost:'+port+'/bridge/v1/douyin/media',headers:{'Content-Type':'application/octet-stream','X-UMH-Bridge-Token':token,'X-UMH-Work':work.id,'X-UMH-Url-Hash':hash,'X-UMH-Offset':String(offset),'X-UMH-Total':String(size)},anonymous:true,data:new Blob([bytes.slice(offset,Math.min(size,offset+UPLOAD_CHUNK))]),timeout:60000});
     let result;try{result=JSON.parse(sent.responseText);}catch{throw new Error('send');}const expected=Math.min(size,offset+UPLOAD_CHUNK);
     if(sent.status!==200||result.accepted!==true||result.received!==expected||result.complete!==(expected===size))throw new Error('send');
    }
    done++;
   }catch{failed++;}
  }
  status.textContent=base+' · 受限视频已传送 '+done+' 条'+(failed?'，'+failed+' 条没取到（可刷新页面后重新发送再试）':'')+'。';
 }
 function control(label,action){const b=document.createElement('button');b.textContent=label;b.style.cssText='padding:8px;margin:5px 5px 0 0';b.onclick=async event=>{if(!event.isTrusted||busy)return;busy=true;try{await action();}catch(e){showError(e);}finally{busy=false;}};shadow.append(b);return b;}
 async function configure(){const port=prompt('管理器设置中显示的桥接端口（默认47631）',String(getValue('port',47631)));if(port===null)return;const parsed=Number(port);if(!Number.isInteger(parsed)||parsed<1024||parsed>65535)throw new Error('port');const input=prompt('粘贴配对令牌。同页脚本可能取得令牌；只在你信任的抖音页面使用。','');if(input===null)return;const token=trimToken(input);if(!validToken(token))throw new Error('token');setValue('port',parsed);setValue('token',token);status.textContent='配对信息已保存。';}
 GM_registerMenuCommand('配置统一媒体管理器桥接',()=>configure().catch(showError));control('配置配对',configure);control('读取当前页',()=>collect());
 // Douyin can take several seconds per page on long lists: stop only after about 15 s with nothing new.
 const atFooter=s=>s.end||s.payload.listKind==='saved_folder'&&s.footerReached;
 control('继续加载',async()=>{
  let stalled=0,snapshot=await collect();
  for(let round=0;round<2000&&cached.size<count()&&stalled<LOAD_PATIENCE&&!atFooter(snapshot)&&!batch.limited;round++){
   const before=cached.size;
   await collect('scroll');
   await new Promise(r=>setTimeout(r,1200));
   snapshot=await collect();
   stalled=cached.size===before?stalled+1:0;
  }
  status.textContent+=!snapshot.folderChecked&&(cached.size>=count()||batch.limited)?' · 已到本批上限':
   atFooter(snapshot)?' · 已到当前作品区底部':' · 抖音暂时没有返回更多，可稍后再点“继续加载”';
 });
 control('发送',async()=>{
  const snapshot=await collect();
  const payload={...snapshot.payload,scriptVersion:SCRIPT_VERSION,items:[...cached.values()].slice(0,count())};
  if(!payload.items.length){
   if(snapshot.folderChecked)status.textContent+=' · 已到当前作品区底部，没有新的作品可发送。';
   else if(snapshot.payload.listKind!=='saved_folder')status.textContent='没有可发送的作品，请先加载列表。';
   else status.textContent+=' · 当前没有新的作品可发送。';
   return;
  }
  const data=json(payload);if(byteLength(data)>8*1024*1024)throw new Error('too_large');const token=getValue('token',''),port=getValue('port',47631);if(!validToken(token)||!Number.isInteger(port)||port<1024||port>65535){status.textContent='请先配置配对信息。';return;}
  const accepted=await new Promise((resolve,reject)=>sendRequest({method:'POST',url:`http://localhost:${port}/bridge/v1/douyin/items`,headers:{'Content-Type':'application/json','X-UMH-Bridge-Token':token},anonymous:true,data,timeout:60000,onload:response=>{let result;try{result=JSON.parse(response.responseText);}catch{reject(new Error('send'));return;}if(response.status===200&&result.accepted===true&&Number.isInteger(result.itemCount)){
   for(const item of payload.items)sent.add(item.hrefId);
   batch=newBatch();cached=batch.items;
   status.textContent=`本批已导入 ${result.itemCount} 条（本页已发送共 ${sent.size} 条），请回管理器勾选下载。`+
    (snapshot.folderChecked?'已到当前作品区底部。':'还有更多时，点“继续加载”再发送，已发过的会自动跳过。')+
    folderMessage(folderCheck(snapshot,batch,sent),snapshot.folderChecked);
   resolve(true);
  }else{status.textContent=({bad_token:'配对令牌已失效，请重新配置。',origin_rejected:'请求带Origin，已拒绝；请检查扩展请求方式，不要关闭管理器校验。',too_large:'本批过大，请减小上限。',busy:'管理器正在处理导入，请稍后手动发送。',disabled:'请开启管理器总开关和Edge桥接。',invalid_payload:'本批格式未通过检查，未自动重试。'}[result.code]??'导入未完成，请回管理器检查。');resolve(false);}},onerror:()=>reject(new Error('send')),ontimeout:()=>reject(new Error('send'))}));
  if(accepted)await sendRestricted(payload.items,token,port);
 });
 // The sent set outlives a cleared batch, so keep its source key for the next switch check.
 control('清空本批',async()=>{batch=newBatch();cached=batch.items;status.textContent='本批已清空。';});control('关闭面板',async()=>shell.style.display='none');button.onclick=()=>{shell.style.display=shell.style.display==='none'?'block':'none';};
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',createUi,{once:true});else createUi();
})();
