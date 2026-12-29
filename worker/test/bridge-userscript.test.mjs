import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {readFile} from 'node:fs/promises';import {JSDOM} from '../../bridge/node_modules/jsdom/lib/api.js';
import vm from 'node:vm';
import {largeBridgeWork} from './fixtures/synthetic-bridge-large.mjs';
import {normalizeDouyin} from '../src/shared/normalizers.mjs';
const require=createRequire(import.meta.url);function api(){try{return require('../../bridge/umh-douyin-bridge.user.js');}catch{return {};}}
function fixture(){const dom=new JSDOM('<body><div class="parent-route-container"><div role="tabpanel" id="empty-tab"></div><div data-e2e="user-like-list" id="active"></div><div data-e2e="user-like-list" hidden id="hidden"></div></div>',{url:'https://www.douyin.com/user/self?showTab=like'});dom.window.HTMLElement.prototype.getClientRects=function(){return this.hidden?[]:[{}];};return dom;}
function card(doc,panel,id,awemeId=id){const a=doc.createElement('a');a.href='/video/'+id;a.target='_blank';a.__reactFiber$synthetic={memoizedProps:{awemeInfo:{awemeId,video:{playAddr:['https://v1.zjcdn.com/synthetic.mp4']}}}};doc.getElementById(panel).append(a);return a;}
test('standalone reader API exists',()=>assert.equal(typeof api().readSnapshot,'function'));

test('after clearing a batch, dedup stays on this list but never carries into another list',async()=>{
 const c=await controller('raw');
 try{
  const d=c.w.document;
  card(d,'active','111');c.values.set('token','A'.repeat(43));
  await c.click('发送');
  await c.click('清空本批');await c.click('发送');
  assert.equal(c.requests.length,1);
  await c.click('清空本批');
  c.dom.reconfigure({url:'https://www.douyin.com/user/self?showTab=favorite_collection'});
  d.getElementById('active').dataset.e2e='user-favorite-list';
  card(d,'active','222');
  await c.click('读取当前页');await c.click('发送');
  assert.equal(c.requests.length,2);
  const payload=JSON.parse(c.requests[1].data);
  assert.equal(payload.listKind,'saved');
  assert.deepEqual(payload.items.map(x=>x.hrefId),['111','222']);
 }finally{c.dom.window.close();}
});

test('card captions, hidden footers and unrelated sentences do not signal the end of a list',()=>{
 const dom=fixture(),d=dom.window.document;
 try{
  const work=card(d,'active','123'),footer=d.createElement('span');
  const ended=()=>api().readPage(d,dom.window.location,20,'liked').end;
  work.innerHTML='<span>没有更多遗憾</span>';assert.equal(ended(),false);
  work.firstChild.textContent='已经到底';assert.equal(ended(),false);
  work.textContent='';footer.textContent='已经到底';footer.hidden=true;
  d.getElementById('active').append(footer);assert.equal(ended(),false);
  footer.hidden=false;footer.textContent='今天没有更多消息';assert.equal(ended(),false);
  footer.textContent=' 暂时没有更多了～ ';assert.equal(ended(),true);
 }finally{dom.window.close();}
});

function chunkAck(request){
 const received=Number(request.headers['X-UMH-Offset'])+request.data.size;
 return {status:200,responseText:JSON.stringify({accepted:true,received,complete:received===Number(request.headers['X-UMH-Total'])})};
}

test('a footer below an unbound work cannot prove that collection finished',()=>{
 const dom=fixture(),d=dom.window.document;
 try{
  const work=card(d,'active','123','999'),footer=d.createElement('span');
  footer.textContent='没有更多了';d.getElementById('active').append(footer);
  const read=()=>api().readPage(d,dom.window.location,20,'liked');
  assert.equal(read().payload.items.length,0);
  assert.equal(read().unresolvedCount,1);assert.equal(read().end,false);
  card(d,'active','123'); // the same work was hydrated in a second card
  assert.equal(read().unresolvedCount,0);assert.equal(read().end,true);
  assert.equal(read().payload.items.length,1);
 }finally{dom.window.close();}
});

test('a visible end marker does not override a user selected batch limit',()=>{
 const dom=fixture(),d=dom.window.document;
 try{
  card(d,'active','111');card(d,'active','222');
  d.getElementById('active').append('没有更多');
  const batch=api().readPage(d,dom.window.location,1,'liked');
  assert.equal(batch.payload.items.length,1);assert.equal(batch.end,false);
  assert.equal(api().readPage(d,dom.window.location,20,'liked').end,true);
 }finally{dom.window.close();}
});

test('a truncated non-range video cannot be staged either',async()=>{
 const result=await checkTransfer({status:200,responseHeaders:'Content-Length: 2048',response:new ArrayBuffer(1024)});
 assert.equal(result.uploads,0);assert.match(result.text,/1 条没取到/);
});

async function checkTransfer(get,ack=chunkAck){
 const c=await controller('raw',r=>r.method==='GET'?get:r.url.endsWith('/media')?ack(r):{status:200,responseText:'{"accepted":true,"itemCount":1}'});
 try{
  const a=card(c.w.document,'active','111');
  a.__reactFiber$synthetic.memoizedProps.awemeInfo.video={playAddr:[{src:restrictedSrc}]};
  c.values.set('token','A'.repeat(43));await c.click('发送');
  return {uploads:c.requests.filter(r=>r.url.endsWith('/media')).length,text:c.text()};
 }finally{c.dom.window.close();}
}

test('a range response can be staged only when it demonstrably covers the complete file',async()=>{
 const get={status:206,response:new ArrayBuffer(1024)};
 for(const responseHeaders of ['Content-Range: bytes 0-1023/4096','Content-Range: bytes 1-1024/1025','Content-Range: bytes 0-512/513','Content-Range: bytes 0-1023/*','']){
  const result=await checkTransfer({...get,responseHeaders});
  assert.equal(result.uploads,0,responseHeaders);assert.match(result.text,/1 条没取到/);
 }
 const full=await checkTransfer({...get,responseHeaders:'content-range: bytes 0-1023/1024\r\nContent-Length: 1024'});
 assert.equal(full.uploads,1);assert.match(full.text,/已传送 1 条/);
});

test('a mismatched byte count or incomplete final acknowledgement cannot report success',async()=>{
 for(const progress of [{received:1024,complete:false},{received:1,complete:true},{}]){
  const result=await checkTransfer({status:200,response:new ArrayBuffer(1024)},()=>({status:200,responseText:JSON.stringify({accepted:true,...progress})}));
  assert.equal(result.uploads,1);assert.match(result.text,/1 条没取到/);
 }
 const early=await checkTransfer({status:200,response:new ArrayBuffer(4*1024*1024+1)},()=>({status:200,responseText:JSON.stringify({accepted:true,received:4*1024*1024,complete:true})}));
 assert.equal(early.uploads,1);assert.match(early.text,/1 条没取到/);
});

test('unused live-video covers are removed while main video cover stays intact',()=>{const dom=fixture(),d=dom.window.document;try{const raw=largeBridgeWork();for(const image of raw.images)if(image.video)image.video.cover={urlList:['https://p3.douyinpic.com/'+'x'.repeat(6000)+'.webp']};const a=card(d,'active',raw.awemeId);a.__reactFiber$synthetic.memoizedProps.awemeInfo=raw;const p=api().readSnapshot(d,dom.window.location,1,'liked');assert.equal(p.items[0].oversized,undefined);assert.equal(p.items[0].aweme.images[0].video.cover,undefined);assert.deepEqual(p.items[0].aweme.video.cover,raw.video.cover);assert.deepEqual(normalizeDouyin(p.items[0].aweme),normalizeDouyin(raw));}finally{dom.window.close();}});

test('505KiB work prunes unused fields without changing normalization and imports165assets',async()=>{const dom=fixture(),d=dom.window.document;try{const raw=largeBridgeWork(),a=card(d,'active',raw.awemeId);a.__reactFiber$synthetic.memoizedProps.awemeInfo=raw;assert.ok(Buffer.byteLength(JSON.stringify(raw))>500*1024);const p=api().readSnapshot(d,dom.window.location,1,'liked');assert.equal(p.items.length,1);assert.equal(p.items[0].aweme.unused,undefined);assert.ok(Buffer.byteLength(JSON.stringify(p.items[0].aweme))<256*1024);assert.deepEqual(normalizeDouyin(p.items[0].aweme),normalizeDouyin(raw));const {importBridge}=await import('../src/shared/bridge-import.mjs'),events=[];await importBridge({request:{source:{platform:'douyin',kind:'bridge'},bridgePayload:p},signal:new AbortController().signal,emit:async(type,e)=>events.push({type,...e})});assert.equal(events[0].item.mediaResolved,true);assert.equal(events[0].item.media.length,165);assert.ok(Buffer.byteLength(JSON.stringify(events[0]))>65536);}finally{dom.window.close();}});

test('oversized pruned work consumes first slot and sends explicit placeholder with warning',async()=>{const c=await controller('raw');try{const first=card(c.w.document,'active','111');first.__reactFiber$synthetic.memoizedProps.awemeInfo.desc='x'.repeat(270000);card(c.w.document,'active','222');c.setLimit(1);await c.click('读取当前页');assert.match(c.text(),/已识别 1 条/);assert.match(c.text(),/已跳过 1 个过大作品/);c.values.set('token','A'.repeat(43));await c.click('发送');assert.equal(c.requests.length,1);const p=JSON.parse(c.requests[0].data);assert.deepEqual(p.items,[{hrefId:'111',oversized:true}]);const {importBridge}=await import('../src/shared/bridge-import.mjs'),rows=[];await importBridge({request:{source:{platform:'douyin',kind:'bridge'},bridgePayload:p},signal:new AbortController().signal,emit:async(type,e)=>rows.push({type,...e})});assert.equal(rows[0].item.mediaResolved,false);assert.equal(rows[0].item.selected,false);assert.match(rows[0].item.title,/过大，暂不支持/);}finally{c.dom.window.close();}});

test('bridge field whitelist equals canonical normalizer schema and covers observed property reads',async()=>{const n=await import('../src/shared/normalizers.mjs');assert.ok(n.DOUYIN_BRIDGE_FIELDS);assert.deepEqual(api().douyinFields,n.DOUYIN_BRIDGE_FIELDS);const spec=n.DOUYIN_BRIDGE_FIELDS;const trace=(value,group='root',depth=0)=>{if(!value||typeof value!=='object')return value;if(Array.isArray(value))return value.map(v=>trace(v,group,depth));return new Proxy(value,{get(target,key){if(typeof key!=='string')return target[key];assert.ok((spec[group]??[]).includes(key),group+'.'+key+' missing from whitelist');const next=group==='root'?(key==='images'?'image':['authorInfo','author'].includes(key)?'author':key==='video'?'video':'url'):group==='image'&&key==='video'?'liveVideo':'url';return trace(target[key],next,depth+1);}});};for(const raw of [largeBridgeWork(),{aweme_id:'123',author:{sec_uid:'synthetic',nickname:'A'},video:{play_addr:{url_list:['https://v1.zjcdn.com/a.mp4']},cover:{url_list:['https://p3.douyinpic.com/a.webp']}}}]){normalizeDouyin(trace(raw));assert.deepEqual(normalizeDouyin(api().pruneDouyin(raw)),normalizeDouyin(raw));}});
test('empty visible tabpanel with real list outside: exact fiber ID, dedup and limit',()=>{const dom=fixture(),d=dom.window.document;card(d,'active','123');card(d,'active','123');card(d,'active','124','999');card(d,'hidden','125');card(d,'active','126');const result=api().readSnapshot(d,dom.window.location,1,'liked');assert.deepEqual(result.items.map(x=>x.hrefId),['123']);assert.equal(result.listKind,'liked');assert.equal(result.page.tab,'like');assert.equal(result.viewer,undefined);dom.window.close();});
test('fiber walk stops at20 and refuses multiple visible lists or foreign links',()=>{const dom=fixture(),d=dom.window.document;const a=card(d,'active','123');let f=a.__reactFiber$synthetic;for(let i=0;i<20;i++)f={memoizedProps:{},return:f};a.__reactFiber$synthetic=f;const foreign=card(d,'active','124');foreign.href='https://foreign.invalid/video/124';assert.equal(api().readSnapshot(d,dom.window.location,20,'liked').items.length,0);d.getElementById('hidden').hidden=false;assert.throws(()=>api().readSnapshot(d,dom.window.location,20,'liked'),/visible_panel/);dom.window.close();});
test('raw, js and dom modes are allowed while unknown mode stays disabled',async()=>{for(const sandboxMode of ['raw','js','dom'])assert.equal(api().canPair({sandboxMode}),true);assert.equal(api().canPair(undefined),false);let reads=0;vm.runInNewContext(await readFile(new URL('../../bridge/umh-douyin-bridge.user.js',import.meta.url),'utf8'),{TextEncoder,GM_info:{},GM_registerMenuCommand:()=>{},GM_getValue:()=>{reads++;}});assert.equal(reads,0);});

async function controller(mode,respond=()=>({status:200,responseText:'{"accepted":true,"itemCount":1}'})){const dom=fixture(),w=dom.window,menus=new Map(),values=new Map(),requests=[];let shadow,injects=0,tokenReads=0;w.TextEncoder=TextEncoder;w.GM_info={sandboxMode:mode};w.GM_getValue=(key,fallback)=>{if(key==='token')tokenReads++;return values.get(key)??fallback;};w.GM_setValue=(key,value)=>values.set(key,value);w.GM_registerMenuCommand=(label,fn)=>menus.set(label,fn);w.GM_addElement=()=>{injects++;throw new Error('raw/js must read directly');};w.GM_xmlhttpRequest=request=>{requests.push(request);request.onload(respond(request));};const attach=w.Element.prototype.attachShadow;w.Element.prototype.attachShadow=function(options){shadow=attach.call(this,options);return shadow;};const script=await readFile(new URL('../../bridge/umh-douyin-bridge.user.js',import.meta.url),'utf8');const context=vm.createContext({window:w,document:w.document,location:w.location,GM_info:w.GM_info,GM_getValue:w.GM_getValue,GM_setValue:w.GM_setValue,GM_registerMenuCommand:w.GM_registerMenuCommand,GM_addElement:w.GM_addElement,GM_xmlhttpRequest:w.GM_xmlhttpRequest,TextEncoder,URL,Blob,setTimeout,clearTimeout,crypto:globalThis.crypto,prompt:(...args)=>w.prompt(...args),alert:()=>{}});vm.runInContext(script,context);w.document.dispatchEvent(new w.Event('DOMContentLoaded'));return {dom,w,context,menus,values,requests,chooseKind(value){shadow.querySelector('select').value=value;},setLimit(n){shadow.querySelector('input').value=String(n);},get injects(){return injects;},get tokenReads(){return tokenReads;},async click(label){const button=[...(shadow?.querySelectorAll('button')??[])].find(b=>b.textContent===label);assert.ok(button,'missing '+label);await button.onclick({isTrusted:true});},text:()=>shadow?.textContent??''};}

for(const mode of ['raw','js'])test(`${mode} reads directly without injection, token is read only on explicit send`,async()=>{const c=await controller(mode);try{card(c.w.document,'active','123');await c.click('读取当前页');assert.match(c.text(),/已识别 1 条/);assert.equal(c.injects,0);assert.equal(c.tokenReads,0);assert.equal(c.requests.length,0);c.values.set('token','A'.repeat(43));await c.click('发送');assert.equal(c.requests.length,1);assert.equal(c.requests[0].anonymous,true);assert.equal(c.requests[0].url,'http://localhost:47631/bridge/v1/douyin/items');assert.equal(c.requests[0].headers['X-UMH-Bridge-Token'],'A'.repeat(43));assert.equal(c.tokenReads,1);}finally{c.dom.window.close();}});

test('pairing uses document-start intrinsic and GM references after page tampering',async()=>{const c=await controller('raw');try{const token='A'.repeat(43),leaks=[];c.context.leaks=leaks;vm.runInContext('String.prototype.trim=function(){leaks.push(String(this));return "poisoned";};const originalTest=RegExp.prototype.test;RegExp.prototype.test=function(value){leaks.push(value);return originalTest.call(this,value);};GM_getValue=()=>{throw new Error("poisoned GM get");};GM_xmlhttpRequest=()=>{throw new Error("poisoned GM request");};',c.context);let prompts=0;c.w.prompt=()=>++prompts===1?'47631':'  '+token+'  ';await [...c.menus.values()][0]();assert.equal(c.values.get('token'),token);assert.deepEqual(leaks,[]);card(c.w.document,'active','123');await c.click('发送');assert.equal(c.requests.length,1);assert.equal(c.requests[0].headers['X-UMH-Bridge-Token'],token);assert.ok(!leaks.some(s=>String(s).includes(token)));}finally{c.dom.window.close();}});
test('snake and nested props work while profile author is not inferred as viewer',()=>{const dom=fixture(),d=dom.window.document;const first=card(d,'active','123'),second=card(d,'active','124');first.__reactFiber$synthetic.memoizedProps={aweme_info:{aweme_id:'123'}};second.__reactFiber$synthetic.memoizedProps={itemInfo:{awemeInfo:{awemeId:'124'}}};dom.window.__INITIAL_STATE__={user:{userInfo:{secUid:'profile-author',nickname:'Author'}}};const result=api().readSnapshot(d,dom.window.location,20,'liked');assert.deepEqual(result.items.map(x=>x.hrefId),['123','124']);assert.equal(result.viewer,undefined);dom.window.__INITIAL_STATE__.user.selfUserInfo={secUid:'synthetic-self',nickname:'Self'};assert.equal(api().readSnapshot(d,dom.window.location,20,'liked').viewer,undefined);Object.defineProperty(dom.window,'__INITIAL_STATE__',{get(){throw new Error('must not read legacy state');}});assert.equal(api().readSnapshot(d,dom.window.location,20,'liked').viewer,undefined);dom.window.close();});
test('page reader bounds aggregate raw memory before crossing worlds',()=>{const dom=fixture(),d=dom.window.document;for(let i=1;i<=45;i++){const a=card(d,'active',String(i));a.__reactFiber$synthetic.memoizedProps.awemeInfo.desc='x'.repeat(220000);}const snapshot=api().readPage(d,dom.window.location,1000,'liked');assert.ok(Buffer.byteLength(JSON.stringify(snapshot.payload))<=8*1024*1024);assert.equal(snapshot.limitedBySize,true);assert.ok(snapshot.payload.items.length<45);dom.window.close();});
test('cross-round batch accumulation stays within8MiB and does not keep scrolling',()=>{const methods=api();assert.equal(typeof methods.mergeBatch,'function');const batch=methods.newBatch();for(let round=0;round<10;round++)methods.mergeBatch(batch,Array.from({length:10},(_,i)=>({hrefId:String(round*10+i),aweme:{extra:'x'.repeat(200000)}})),1000);assert.ok(batch.bytes<=8*1024*1024-4096);assert.equal(batch.limited,true);assert.ok(batch.items.size<100);});

test('saved list with nested post list is selected, profile refuses that nested list',()=>{const dom=fixture(),d=dom.window.document;try{dom.reconfigure({url:'https://www.douyin.com/user/self?showTab=favorite_collection'});const saved=d.getElementById('active');saved.dataset.e2e='user-favorite-list';saved.innerHTML='<div data-e2e="user-post-list" id="nested-post"></div>';card(d,'nested-post','123');assert.deepEqual(api().readSnapshot(d,dom.window.location,20,'saved').items.map(x=>x.hrefId),['123']);dom.reconfigure({url:'https://www.douyin.com/user/self?showTab=post'});assert.throws(()=>api().readSnapshot(d,dom.window.location,20,'profile'),/visible_panel/);const own=d.createElement('div');own.id='standalone-post';own.dataset.e2e='user-post-list';saved.parentElement.append(own);card(d,'standalone-post','125');assert.deepEqual(api().readSnapshot(d,dom.window.location,20,'profile').items.map(x=>x.hrefId),['125']);}finally{dom.window.close();}});

test('end marker in bounded list parent stops scrolling, unrelated list marker does not',()=>{const dom=fixture(),d=dom.window.document;try{card(d,'active','123');const sibling=d.createElement('div');sibling.dataset.e2e='user-post-list';sibling.textContent='没有更多';d.getElementById('active').parentElement.append(sibling);assert.equal(api().readPage(d,dom.window.location,20,'liked').end,false);const end=d.createElement('span');end.textContent='已经到底';sibling.after(end);assert.equal(api().readPage(d,dom.window.location,20,'liked').end,true);let scrolls=0;d.querySelector('.parent-route-container').scrollBy=()=>scrolls++;api().readPage(d,dom.window.location,20,'liked','scroll');assert.equal(scrolls,1);}finally{dom.window.close();}});

function folderFixture(url='https://www.douyin.com/user/self?from_tab_name=main&showSubTab=favorite_folder&showTab=favorite_collection'){const dom=new JSDOM('<body><div class="parent-route-container"><div id="folders"><div id="f1">平底鞋</div><div id="f2">板鞋</div></div><div id="grid"></div></div>',{url});dom.window.HTMLElement.prototype.getClientRects=function(){return this.hidden?[]:[{}];};return dom;}
test('opened 收藏夹 is read without a list marker and named from the open folder component',()=>{const dom=folderFixture(),d=dom.window.document;try{const grid=d.getElementById('grid');grid.__reactFiber$synthetic={memoizedProps:{},return:{memoizedProps:{currentFolder:{collects_name:'板鞋',collects_id_str:'7300000000000000001'}}}};card(d,'grid','123');card(d,'grid','124');
 const p=api().readPage(d,dom.window.location,20,'');assert.equal(p.payload.listKind,'saved_folder');assert.equal(p.payload.page.tab,'favorite_folder');assert.deepEqual(p.payload.folder,{title:'板鞋',id:'7300000000000000001'});assert.deepEqual(p.payload.items.map(x=>x.hrefId),['123','124']);assert.match(p.pageKey,/7300000000000000001$/);}finally{dom.window.close();}});
test('opened 收藏夹 without links uses the work component and the one selected folder entry',()=>{const dom=folderFixture(),d=dom.window.document;try{const grid=d.getElementById('grid');for(const id of ['201','202']){const div=d.createElement('div');div.__reactFiber$synthetic={memoizedProps:{},return:{memoizedProps:{awemeInfo:{awemeId:id,video:{playAddr:['https://v1.zjcdn.com/synthetic.mp4']}}}}};grid.append(div);}
 d.getElementById('f1').__reactFiber$synthetic={memoizedProps:{},return:{memoizedProps:{folder:{collects_name:'平底鞋'},isSelected:false}}};d.getElementById('f2').__reactFiber$synthetic={memoizedProps:{},return:{memoizedProps:{folder:{collects_name:'板鞋'},isSelected:true}}};
 const p=api().readSnapshot(d,dom.window.location,20,'');assert.equal(p.listKind,'saved_folder');assert.deepEqual(p.folder,{title:'板鞋'});assert.deepEqual(p.items.map(x=>x.hrefId),['201','202']);}finally{dom.window.close();}});
test('opened 收藏夹 with no works or ambiguous selection reports clearly and never guesses a name',()=>{const dom=folderFixture(),d=dom.window.document;try{assert.throws(()=>api().readSnapshot(d,dom.window.location,20,''),/folder_empty/);card(d,'grid','301');for(const id of ['f1','f2'])d.getElementById(id).__reactFiber$synthetic={memoizedProps:{},return:{memoizedProps:{folder:{collects_name:id},isSelected:true}}};const p=api().readSnapshot(d,dom.window.location,20,'');assert.equal(p.folder,undefined);assert.deepEqual(p.items.map(x=>x.hrefId),['301']);}finally{dom.window.close();}
 const other=folderFixture('https://www.douyin.com/user/self?showTab=like');try{card(other.window.document,'grid','401');assert.throws(()=>api().readSnapshot(other.window.document,other.window.location,20,'saved_folder'),/visible_panel/);}finally{other.window.close();}});
test('observed Douyin folder entry {id,name,active} names the open folder; inactive entries never do',()=>{const dom=folderFixture(),d=dom.window.document;try{card(d,'grid','501');d.getElementById('f1').__reactFiber$synthetic={memoizedProps:{},return:{memoizedProps:{id:'7300000000000000002',name:'平底鞋',active:false,total:123}}};d.getElementById('f2').__reactFiber$synthetic={memoizedProps:{},return:{memoizedProps:{id:'7300000000000000003',name:'板鞋',active:true,total:142}}};
 assert.deepEqual(api().readSnapshot(d,dom.window.location,20,'').folder,{title:'板鞋',id:'7300000000000000003'});
 d.getElementById('f2').__reactFiber$synthetic.return.memoizedProps.active=false;assert.equal(api().readSnapshot(d,dom.window.location,20,'').folder,undefined);}finally{dom.window.close();}});
test('folder column inside the works container still names the open folder (live Douyin layout)',()=>{const dom=new JSDOM('<body><div class="parent-route-container"><div id="area"><div id="folders"><div id="f1">平底鞋</div><div id="f2">板鞋</div></div><div id="grid"></div></div><div id="grid2"></div></div>',{url:'https://www.douyin.com/user/self?showSubTab=favorite_folder&showTab=favorite_collection'});dom.window.HTMLElement.prototype.getClientRects=function(){return this.hidden?[]:[{}];};const d=dom.window.document;try{
 card(d,'grid','601');card(d,'grid2','602');d.getElementById('f2').__reactFiber$synthetic={memoizedProps:{},return:{memoizedProps:{id:'7300000000000000004',name:'板鞋',active:true,total:142}}};d.getElementById('f1').__reactFiber$synthetic={memoizedProps:{},return:{memoizedProps:{id:'7300000000000000005',name:'平底鞋',active:false,total:123}}};
 const p=api().readSnapshot(d,dom.window.location,20,'');assert.deepEqual(p.folder,{title:'板鞋',id:'7300000000000000004'});assert.deepEqual(p.items.map(x=>x.hrefId),['601','602']);}finally{dom.window.close();}});
test('after a send, the next batch from the same page skips works already sent (lists over 1000)',async()=>{const c=await controller('raw');try{for(const id of ['111','222','333'])card(c.w.document,'active',id);c.setLimit(2);c.values.set('token','A'.repeat(43));
 await c.click('读取当前页');assert.match(c.text(),/已识别 2 条/);await c.click('发送');assert.match(c.text(),/本页已发送共 2 条/);assert.deepEqual(JSON.parse(c.requests[0].data).items.map(x=>x.hrefId),['111','222']);
 await c.click('读取当前页');assert.match(c.text(),/已识别 1 条/);await c.click('发送');assert.deepEqual(JSON.parse(c.requests[1].data).items.map(x=>x.hrefId),['333']);assert.match(c.text(),/本页已发送共 3 条/);}finally{c.dom.window.close();}});
test('reader exclude list skips already-sent works before the per-batch limit applies',()=>{const dom=fixture(),d=dom.window.document;try{for(const id of ['1','2','3','4'])card(d,'active',id);const p=api().readSnapshot(d,dom.window.location,2,'liked',undefined,api().douyinFields,api().pruneDouyin,['1','2']);assert.deepEqual(p.items.map(x=>x.hrefId),['3','4']);}finally{dom.window.close();}});

test('sent batches carry the script version, which matches the userscript header',async()=>{const source=await readFile(new URL('../../bridge/umh-douyin-bridge.user.js',import.meta.url),'utf8');const header=source.match(/^\/\/ @version\s+(\S+)/m)?.[1];assert.equal(api().scriptVersion,header);assert.match(source,/^\/\/ @updateURL\s+http:\/\/localhost:47631\/bridge\/v1\/douyin\/umh-douyin-bridge\.user\.js\s*$/m);const c=await controller('raw');try{card(c.w.document,'active','123');c.values.set('token','A'.repeat(43));await c.click('发送');const p=JSON.parse(c.requests[0].data);assert.equal(p.scriptVersion,header);const {validateBridge}=await import('../src/shared/bridge-import.mjs');assert.equal(validateBridge(p).scriptVersion,header);const {scriptVersion,...old}=p;assert.doesNotThrow(()=>validateBridge(old));for(const bad of ['0.2','v0.2.0',2,'0.2.0 '])assert.throws(()=>validateBridge({...p,scriptVersion:bad}),/invalid_bridge/);}finally{c.dom.window.close();}});
import {createHash} from 'node:crypto';
const restrictedSrc='https://video-web-cn.douyin.com/synthetic/abc/video/tos/?a=6383&br=1';
test('restrictedVideo picks the main video the manager will download, and only on the restricted host',()=>{const pick=api().restrictedVideo;const raw={aweme_id:'1',video:{playAddr:[{src:restrictedSrc},{src:'https://video-web-cn.douyin.com/other'}]}};assert.equal(pick(raw),new URL(normalizeDouyin(raw).media[0].url).href);assert.equal(pick({video:{playAddr:['https://v1.zjcdn.com/a.mp4']}}),null);assert.equal(pick({images:[{urlList:['https://p3.douyinpic.com/a.webp']}],video:{playAddr:[{src:restrictedSrc}]}}),null);assert.equal(pick(null),null);});
test('after a send, a friend-only video is fetched with the Edge session and handed over in ordered chunks',async()=>{const video=new Uint8Array(9*1024*1024).fill(7);video.set([0,0,0,24,102,116,121,112],0);const c=await controller('raw',request=>request.method==='GET'?{status:200,response:video.buffer}:request.url.endsWith('/bridge/v1/douyin/media')?chunkAck(request):{status:200,responseText:'{"accepted":true,"itemCount":2}'});try{const a=card(c.w.document,'active','111');a.__reactFiber$synthetic.memoizedProps.awemeInfo.video={playAddr:[{src:restrictedSrc}]};card(c.w.document,'active','222');c.values.set('token','A'.repeat(43));await c.click('发送');const fetched=c.requests.filter(r=>r.method==='GET');assert.equal(fetched.length,1);assert.equal(fetched[0].url,new URL(restrictedSrc).href);assert.notEqual(fetched[0].anonymous,true);const uploads=c.requests.filter(r=>r.url.endsWith('/bridge/v1/douyin/media'));assert.deepEqual(uploads.map(r=>r.headers['X-UMH-Offset']),['0',String(4*1024*1024),String(8*1024*1024)]);const hash=createHash('sha256').update(new URL(restrictedSrc).href).digest('hex');for(const r of uploads){assert.equal(r.anonymous,true);assert.equal(r.url,'http://localhost:47631/bridge/v1/douyin/media');assert.equal(r.headers['X-UMH-Work'],'111');assert.equal(r.headers['X-UMH-Url-Hash'],hash);assert.equal(r.headers['X-UMH-Total'],String(video.byteLength));}assert.equal((await uploads[2].data.arrayBuffer()).byteLength,1024*1024);assert.match(c.text(),/受限视频已传送 1 条/);}finally{c.dom.window.close();}});
test('a refused restricted fetch is reported and nothing is uploaded',async()=>{const c=await controller('raw',request=>request.method==='GET'?{status:403,response:new ArrayBuffer(0)}:{status:200,responseText:'{"accepted":true,"itemCount":1}'});try{const a=card(c.w.document,'active','111');a.__reactFiber$synthetic.memoizedProps.awemeInfo.video={playAddr:[{src:restrictedSrc}]};c.values.set('token','A'.repeat(43));await c.click('发送');assert.equal(c.requests.filter(r=>r.url.endsWith('/media')).length,0);assert.match(c.text(),/1 条没取到/);}finally{c.dom.window.close();}});

test('restrictedMedia also picks live-photo clips on the restricted host, in the order the manager downloads them',()=>{
 const pick=api().restrictedMedia;const clip=n=>'https://video-web-cn.douyin.com/synthetic/clip'+n+'/?a=6383';
 const post={aweme_id:'7431972549233315129',images:[{urlList:['https://p3.douyinpic.com/1.webp'],video:{playAddr:[{src:clip(1)},{src:'https://v3-dy-o.zjcdn.com/c1.mp4'}]}},{urlList:['https://p3.douyinpic.com/2.webp']},{urlList:['https://p3.douyinpic.com/3.webp'],video:{playAddr:[{src:'https://v3-dy-o.zjcdn.com/c3.mp4'}]}},{urlList:['https://p3.douyinpic.com/4.webp'],video:{playAddr:[{src:clip(4)}]}}],video:{playAddr:[{src:restrictedSrc}]}};
 const managerClips=normalizeDouyin(post).media.filter(m=>m.kind==='video').map(m=>new URL(m.url).href).filter(u=>new URL(u).hostname==='video-web-cn.douyin.com');
 assert.deepEqual(pick(post),[new URL(clip(1)).href,new URL(clip(4)).href]);assert.deepEqual(pick(post),managerClips);
 assert.deepEqual(pick({aweme_id:'1',video:{playAddr:[{src:restrictedSrc}]}}),[new URL(restrictedSrc).href]);
 assert.deepEqual(pick({aweme_id:'2',images:[{urlList:['https://p3.douyinpic.com/a.webp']}]}),[]);assert.deepEqual(pick(null),[]);
 assert.equal(api().restrictedVideo(post),null);
});

function componentCard(d,parent,id){
 const el=d.createElement('div');
 el.__reactFiber$synthetic={memoizedProps:{awemeInfo:{awemeId:id,video:{playAddr:['https://v1.zjcdn.com/mock.mp4']}}}};
 parent.append(el);return el;
}
function selectFolder(d,total){
 const grid=d.getElementById('grid');
 grid.__reactFiber$synthetic={memoizedProps:{currentFolder:{collects_name:'Synthetic',collects_id_str:'91'}}};
 d.getElementById('f2').__reactFiber$synthetic={memoizedProps:{id:'91',name:'Synthetic',active:true,total}};
 return grid;
}
async function batchFolder(total,available){
 const c=await controller('raw',req=>({status:200,responseText:JSON.stringify({accepted:true,itemCount:JSON.parse(req.data).items.length})}));
 c.values.set('token','A'.repeat(43));
 c.w.history.replaceState({},'', '/user/self?showTab=favorite_collection&showSubTab=favorite_folder');
 const d=c.w.document,route=d.querySelector('.parent-route-container');
 route.innerHTML='<div id="folders"><div id="f2"></div></div><div id="grid"></div>';
 c.grid=selectFolder(d,total);c.moves=0;route.scrollBy=()=>c.moves++;
 for(let i=1;i<=available;i++)card(d,'grid',String(i));
 return c;
}
test('folder batch: six imports distinguish the current batch from cumulative unique works and the final gap',async()=>{
 const c=await batchFolder(126,111);
 try{
  const {importBridge}=await import('../src/shared/bridge-import.mjs');
  card(c.w.document,'grid','1');c.grid.append('没有更多了');
  const ids=[];
  for(const batchSize of [20,20,20,20,20,11]){
   await c.click('读取当前页');
   assert.match(c.text(),new RegExp('本批已识别 '+batchSize+' 条'));
   assert.match(c.text(),new RegExp('累计识别去重 '+(ids.length+batchSize)+' 条'));
   if(batchSize===20)assert.doesNotMatch(c.text(),/相差|不可见|数量与标数不一致/);
   await c.click('发送');
   const payload=JSON.parse(c.requests.at(-1).data);
   assert.equal(payload.items.length,batchSize);
   const result=await importBridge({request:{source:{platform:'douyin',kind:'bridge'},bridgePayload:payload},signal:new AbortController().signal,
    emit:async(type,e)=>{if(type==='item')ids.push(e.item.contentId);}});
   assert.deepEqual(result,{status:'completed',completeness:'partial',reasonCode:'bridge_snapshot'});
   assert.match(c.text(),new RegExp('本页已发送共 '+ids.length+' 条'));
   if(ids.length<111)assert.doesNotMatch(c.text(),/相差|不可见|数量与标数不一致/);
  }
  assert.deepEqual(ids,Array.from({length:111},(_,i)=>String(i+1)));
  for(const action of [null,'继续加载','发送']){
   if(action)await c.click(action);
   assert.match(c.text(),/收藏夹标数 126.*累计识别去重 111 条.*相差 15 条/);
   assert.doesNotMatch(c.text(),/再发送|请先加载|已全部|不可见/);
  }
  assert.equal(c.requests.length,6);assert.equal(c.moves,0);
 }finally{c.dom.window.close();}
});
test('folder batch: no difference before a footer or while a card remains unresolved',async()=>{
 const c=await batchFolder(8,3);
 try{
  await c.click('发送');assert.doesNotMatch(c.text(),/相差|不可见/);
  const pending=card(c.w.document,'grid','4');delete pending.__reactFiber$synthetic;
  c.grid.append('没有更多了');await c.click('读取当前页');
  assert.match(c.text(),/1 条未识别/);assert.doesNotMatch(c.text(),/相差|不可见/);
 }finally{c.dom.window.close();}
});
test('folder batch: a smaller limit leaves pending works, exact final batch and duplicate at footer are accounted for',async()=>{
 const c=await batchFolder(9,4);
 try{
  card(c.w.document,'grid','4');c.grid.append('没有更多了');
  await c.click('读取当前页');c.setLimit(2);
  await c.click('发送');assert.doesNotMatch(c.text(),/相差|不可见/);
  await c.click('发送');assert.match(c.text(),/累计识别去重 4 条.*相差 5 条/);
  assert.doesNotMatch(c.text(),/再发送|已全部/);
  assert.deepEqual(c.requests.map(r=>JSON.parse(r.data).items.map(x=>x.hrefId)),[['1','2'],['3','4']]);
 }finally{c.dom.window.close();}
});
test('folder batch: byte cap leaves unread works even when count is below limit',async()=>{
 const c=await batchFolder(48,36);
 try{
  c.setLimit(40);
  for(const el of c.grid.children)el.__reactFiber$synthetic.memoizedProps.awemeInfo.desc='x'.repeat(250000);
  c.grid.append('没有更多了');await c.click('发送');
  const n=JSON.parse(c.requests[0].data).items.length;
  assert.ok(n>0&&n<36);assert.doesNotMatch(c.text(),/相差|不可见/);
  await c.click('发送');assert.equal(JSON.parse(c.requests[1].data).items.length,36-n);
  assert.match(c.text(),/累计识别去重 36 条.*相差 12 条/);
 }finally{c.dom.window.close();}
});
test('mixed folder includes confirmed linkless cards once, never neighbours, hidden or conflicting cards',()=>{
 const dom=folderFixture(),d=dom.window.document;
 try{
  const grid=selectFolder(d,4);
  card(d,'grid','101');componentCard(d,grid,'102');card(d,'grid','103');
  componentCard(d,grid,'101');componentCard(d,d.getElementById('folders'),'999');
  componentCard(d,grid,'996').hidden=true;
  const different=d.createElement('section');different.setAttribute('data-e2e','user-post-list');grid.append(different);
  componentCard(d,different,'995');
  const conflict=card(d,'grid','104','998');componentCard(d,conflict,'998');
  const slide=card(d,'grid','105');slide.href='/slides/105';
  grid.append('没有更多了');
  const result=api().readPage(d,dom.window.location,100,'');
  assert.deepEqual(result.payload.items.map(i=>i.hrefId),['101','102','103','105']);
  assert.equal(result.unresolvedCount,1);assert.equal(result.end,false);
  const next=api().readPage(d,dom.window.location,2,'',undefined,undefined,undefined,['101','102']);
  assert.deepEqual(next.payload.items.map(i=>i.hrefId),['103','105']);
 }finally{dom.window.close();}
});
test('folder total is a local cross-check across batches, never a source of missing work IDs',()=>{
 const dom=folderFixture(),d=dom.window.document;
 try{
  const grid=selectFolder(d,103);
  for(let i=1;i<=89;i++)card(d,'grid',String(i));
  grid.append('没有更多了');
  const read=()=>api().readPage(d,dom.window.location,200,'');
  let page=read();
  assert.equal(page.payload.items.length,89);assert.equal(page.folderTotal,103);
  assert.equal(Object.hasOwn(page.payload,'folderTotal'),false);
  assert.equal(Object.hasOwn(page.payload.folder,'total'),false);
  const sent=new Set(['1','2','3']);
  const batch=api().newBatch();
  api().mergeBatch(batch,page.payload.items.slice(2),200);
  assert.deepEqual(api().folderCheck(page,batch,sent),{total:103,observed:89,difference:14});
  for(let i=90;i<=103;i++)card(d,'grid',String(i));
  page=read();api().mergeBatch(batch,page.payload.items,200);
  assert.deepEqual(api().folderCheck(page,batch,sent),{total:103,observed:103,difference:0});
  d.getElementById('f2').__reactFiber$synthetic.memoizedProps.id='92';
  assert.throws(read,/folder_visible_panel/);
  d.getElementById('f2').__reactFiber$synthetic.memoizedProps.active=false;
  assert.equal(api().folderCheck(read(),batch,sent),null);
 }finally{dom.window.close();}
});
test('one linked card does not hide a linkless sibling under the same verified folder grid',()=>{
 const dom=folderFixture(),d=dom.window.document;
 try{
  const grid=selectFolder(d,2);card(d,'grid','121');componentCard(d,grid,'122');
  componentCard(d,d.body,'123');
  const result=api().readPage(d,dom.window.location,20,'');
  assert.deepEqual(result.payload.items.map(i=>i.hrefId),['121','122']);
 }finally{dom.window.close();}
});

test('synthetic 103: known grid recovers 14 linkless neighbours and excludes 8 outside links',()=>{
 const dom=folderFixture(),d=dom.window.document;
 try{
  const grid=selectFolder(d,103);
  for(let n=1;n<=89;n++)card(d,'grid',String(n));
  for(let n=90;n<=103;n++)componentCard(d,grid,String(n));
  for(let n=104;n<=111;n++)card(d,'folders',String(n));
  grid.append('没有更多了');
  const first=api().readPage(d,dom.window.location,80,'');
  const sent=new Set(first.payload.items.map(i=>i.hrefId));
  assert.equal(sent.size,80);assert.equal(first.end,false);
  const next=api().readPage(d,dom.window.location,80,'',undefined,undefined,undefined,[...sent]);
  const batch=api().newBatch();api().mergeBatch(batch,next.payload.items,80);
  assert.deepEqual([...sent,...batch.items.keys()],Array.from({length:103},(_,i)=>String(i+1)));
  assert.deepEqual(api().folderCheck(next,batch,sent),{total:103,observed:103,difference:0});
  assert.equal(next.end,true);
 }finally{dom.window.close();}
});

for(const [what,query,marker] of [
 ['all saved','showTab=favorite_collection','user-favorite-list'],
 ['likes','showTab=like','user-like-list'],
 ['contradictory sub-tabs','showTab=favorite_collection&showSubTab=favorite_folder&showSubTab=video','user-favorite-list'],
 ['duplicate primary tabs','showTab=favorite_collection&showTab=like&showSubTab=favorite_folder','user-like-list']
])test('an explicit folder selection cannot import '+what+' when the folder view is unconfirmed',async()=>{
 const c=await controller('raw');
 try{
  const d=c.w.document;
  c.w.history.replaceState({},'', '/user/self?'+query);
  d.getElementById('active').dataset.e2e=marker;
  card(d,'active','876');
  c.values.set('token','A'.repeat(43));
  c.chooseKind('saved_folder');
  let moves=0;
  d.querySelector('.parent-route-container').scrollBy=()=>moves++;
  c.setLimit(1);
  await c.click('继续加载');
  await c.click('发送');
  assert.equal(c.requests.length,0);
  assert.equal(c.tokenReads,0);
  assert.equal(moves,0);
  assert.match(c.text(),/未确认当前收藏夹/);
 }finally{c.dom.window.close();}
});

test('a confirmed folder can still be imported after the user corrects the tab',async()=>{
 const c=await controller('raw');
 try{
  const d=c.w.document;
  const visible=d.getElementById('active');
  visible.removeAttribute('data-e2e');
  visible.__reactFiber$fixture={memoizedProps:{currentFolder:{collects_name:'synthetic',collects_id_str:'32'}}};
  card(d,'active','876');
  c.values.set('token','A'.repeat(43));
  c.chooseKind('saved_folder');
  await c.click('读取当前页');
  c.w.history.replaceState({},'', '/user/self?showTab=favorite_collection&showSubTab=favorite_folder');
  await c.click('发送');
  assert.equal(c.requests.length,1);
  const data=JSON.parse(c.requests[0].data);
  assert.equal(data.listKind,'saved_folder');
  assert.equal(data.folder.id,'32');
  assert.deepEqual(data.items.map(i=>i.hrefId),['876']);
 }finally{c.dom.window.close();}
});

for(const ambiguous of [true,false])test('folder rejects '+(ambiguous?'multiple selected folders':'a stale right grid')+' before scrolling',()=>{
 const dom=folderFixture(),d=dom.window.document;
 try{
  selectFolder(d,1);card(d,'grid','120');
  d.getElementById(ambiguous?'f1':'f2').__reactFiber$synthetic={memoizedProps:{id:'92',name:'Another',active:true,total:1}};
  let scrolls=0;d.querySelector('.parent-route-container').scrollBy=()=>scrolls++;
  assert.throws(()=>api().readPage(d,dom.window.location,200,'saved_folder','scroll'),/folder_visible_panel/);
  assert.equal(scrolls,0);
 }finally{dom.window.close()}
});

test('a selected folder without a named root scrolls its own grid and separates surrounding links and duplicates',()=>{
 const dom=folderFixture(),d=dom.window.document;
 try{
  const grid=selectFolder(d,103);delete grid.__reactFiber$synthetic;
  const shell=d.createElement('section');grid.before(shell);shell.append(grid);
  shell.style.overflowY='auto';
  Object.defineProperties(shell,{clientHeight:{value:600},scrollHeight:{value:1800}});
  let inside=0,outside=0;shell.scrollBy=()=>inside++;
  d.querySelector('.parent-route-container').scrollBy=()=>outside++;
  for(let n=1;n<=28;n++)card(d,'grid',String(n));
  for(let n=1;n<=10;n++)card(d,'grid',String(n));
  for(let n=40;n<=47;n++){const a=card(d,'folders',String(n));delete a.__reactFiber$synthetic;}
  d.getElementById('folders').append('没有更多了');
  const r=api().readPage(d,dom.window.location,200,'saved_folder','scroll');
  assert.equal(r.payload.items.length,28);
  assert.deepEqual([inside,outside],[1,0]);
  assert.equal(r.unresolvedCount,0);
  assert.equal(r.outsideLinks,8);
  assert.equal(r.duplicateLinks,10);
  assert.equal(r.end,false);
  assert.equal('outsideLinks' in r.payload,false);
  assert.equal('duplicateLinks' in r.payload,false);
  const bad=card(d,'grid','78','77');
  const changed=api().readPage(d,dom.window.location,200,'saved_folder');
  assert.equal(changed.unresolvedCount,1);assert.equal(changed.outsideLinks,8);assert.equal(changed.end,false);
  bad.remove();grid.append('没有更多了');
  assert.equal(api().readPage(d,dom.window.location,200,'saved_folder').end,false);
 }finally{dom.window.close();}
});

test('folder separates unrelated links when grid and left panel share a route scroller',()=>{
 const dom=folderFixture(),d=dom.window.document;
 try{
  const grid=selectFolder(d,103);delete grid.__reactFiber$synthetic;
  const root=d.querySelector('.parent-route-container');root.style.overflowY='auto';
  Object.defineProperties(root,{clientHeight:{value:800},scrollHeight:{value:3000}});
  for(let i=1;i<=28;i++)card(d,'grid',String(i));
  for(let i=1;i<=10;i++)card(d,'grid',String(i));
  for(let i=40;i<=47;i++){const a=card(d,'folders',String(i));delete a.__reactFiber$synthetic;}
  d.getElementById('folders').append('没有更多了');
  const r=api().readPage(d,dom.window.location,200,'saved_folder');
  assert.equal(r.outsideLinks,8);assert.equal(r.duplicateLinks,10);
  assert.equal(r.unresolvedCount,0);assert.equal(r.payload.items.length,28);
  assert.equal(r.footerReached,false);assert.equal(r.end,false);
  const bad=card(d,'grid','78','77');
  const reread=api().readPage(d,dom.window.location,200,'saved_folder');
  assert.equal(reread.unresolvedCount,1);assert.equal(reread.outsideLinks,8);
 }finally{dom.window.close()}
});

test('a visible end immediately below the verified grid stops scrolling but does not prove all listed works',()=>{
 const dom=folderFixture(),d=dom.window.document;
 try{
  const grid=selectFolder(d,103);delete grid.__reactFiber$synthetic;
  const root=d.querySelector('.parent-route-container');root.style.overflowY='auto';
  Object.defineProperties(root,{clientHeight:{value:800},scrollHeight:{value:3000}});
  const right=d.createElement('section');grid.before(right);right.append(grid);
  for(let i=1;i<=89;i++)card(d,'grid',String(i));
  for(let i=90;i<=97;i++){const a=card(d,'folders',String(i));delete a.__reactFiber$synthetic;}
  const marker=d.createElement('div');marker.innerHTML='<span>没有更多了</span>';right.append(marker);
  const read=()=>api().readPage(d,dom.window.location,200,'saved_folder');
  const r=read();
  assert.equal(r.footerReached,true);assert.equal(r.end,false);
  assert.equal(r.payload.items.length,89);assert.equal(r.outsideLinks,8);
  marker.hidden=true;assert.equal(read().footerReached,false);marker.hidden=false;
  marker.dataset.e2e='user-favorite-list';assert.equal(read().footerReached,false);delete marker.dataset.e2e;
  marker.innerHTML='<button>没有更多了</button>';assert.equal(read().footerReached,false);
  marker.innerHTML='<span>没有更多了</span>';
  d.getElementById('f2').__reactFiber$synthetic.memoizedProps.total=89;
  assert.equal(read().end,true);
 }finally{dom.window.close()}
});
