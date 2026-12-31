import './fixtures/offline-network.mjs';
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright';
import {downloadAsset} from '../src/shared/download.mjs';
import {verifiedBrowser,selectBrowser} from '../src/shared/installed-browser.mjs';
import {kuaishouAdapter} from '../src/adapters/kuaishou.mjs';
import {DiagnosticCollector,diagnosticEntry} from '../src/shared/diagnostics.mjs';

const work='SynthKwai123456',url='https://www.kuaishou.com/short-video/'+work;
const owner=inside=>'<section data-work-id="'+work+'" data-media-count="1">'+inside+'</section>';
const save='<a href="https://cdn.kwimgs.com/PRIVATE.png" download>下载图片</a>';
const menu='<button aria-haspopup="menu" aria-expanded="false">分享</button>';
let browser;
before(async()=>{
  const {file}=await verifiedBrowser(selectBrowser().file);
  browser=await chromium.launch({executablePath:file,chromiumSandbox:true,headless:true});
});
after(async()=>browser?.close());

// Only synthetic documents enter the real browser. No player or download requests.
async function scan(body,{realWait=false,original,paths,transfer}={}){
  const context=await browser.newContext({acceptDownloads:false,serviceWorkers:'block'});
  const create=context.newCDPSession.bind(context),events=[],diagnostics=new DiagnosticCollector();
  let clicks=0,hovers=0,docs=0;
  try{
    await context.exposeBinding('probe',(_,kind)=>{if(kind==='click')clicks++;else hovers++});
    context.newCDPSession=async page=>{
      const session=await create(page),send=session.send.bind(session),urls=new Map();
      session.on('Fetch.requestPaused',e=>urls.set(e.requestId,e.request.url));
      session.send=async(method,params)=>{
        if(method!=='Fetch.continueRequest')return send(method,params);
        const {requestId}=params;
        if(urls.get(requestId)!==url)return send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});
        docs++;
        const html='<!doctype html><title>PRIVATE</title><link rel="icon" href="data:,">'+
          '<body style="padding:70px" onclick="probe(\'click\')">'+body+'</body>';
        return send('Fetch.fulfillRequest',{requestId,responseCode:200,
          responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],
          body:Buffer.from(html).toString('base64')});
      };
      return session;
    };
    const adapter=kuaishouAdapter({open:async()=>context,transfer,wait:realWait?undefined:async()=>{}});
    const result=await adapter[original?'download':'scan']({
      request:{source:{platform:'kuaishou',kind:'single',url},items:original?[original]:[],paths},diagnostics,
      signal:AbortSignal.timeout(12000),emit:async(type,p)=>events.push({type,...p})});
    const rows=diagnostics.snapshot();
    assert.doesNotMatch(JSON.stringify(rows),/PRIVATE|SynthKwai|https|下载|分享/);
    assert.equal(docs,1);
    assert.equal(clicks,0);
    assert.equal(events.filter(e=>e.type==='item').length,result.status==='completed'?1:0);
    const receipts=events.filter(e=>e.type==='receipt').map(e=>e.receipt);
    if(!original)assert.deepEqual(receipts,[]);
    return {result,hovers,receipts,item:events.find(e=>e.type==='item')?.item,
      evidence:rows.filter(r=>r.ksPage),views:rows.filter(r=>r.ksView)};
  }finally{await context.close()}
}

const album=(body)=>'<section data-photo-id="'+work+'">'+body+'</section>';
const slot=(i,body)=>'<figure data-media-index="'+i+'">'+body+'</figure>';
const picture=i=>save.replace('PRIVATE.png','PRIVATE-'+i+'.png');
const shareOnly='<button aria-expanded="true">分享</button><div role="menu"><button>微信扫码分享</button><button>复制</button></div>';
const extraLink=(label,attrs='download')=>'<a href="https://cdn.kwimgs.com/synthetic.png" '+attrs+'>'+label+'</a>';
// The trigger can own a menu rendered at document level. Opening it does not
// authorize a file unless that unique menu itself exposes a save link.
const shareTrigger='<button aria-haspopup="menu" aria-controls="panel" aria-expanded="false" '+
  'onmouseenter="probe(\'hover\');this.setAttribute(\'aria-expanded\',\'true\');document.getElementById(\'panel\').hidden=false">分享</button>';
const portal=(inside)=>'<div id="panel" role="menu" hidden>'+inside+'</div>';
const official='<a href="https://cdn.kwaicdn.com/delivery?s=PRIVATE" type="video/mp4">下载视频<br>到本地</a>';
test('one visible work uniquely controls a detached menu with an explicit typed save',async()=>{
  const {result,hovers,evidence}=await scan(owner(shareTrigger)+portal(official));
  assert.equal(hovers,1);
  assert.equal(result.status,'completed');
  assert.equal(result.completeness,'complete');
  assert.equal(evidence.at(-1).ksLinks,1);
});
test('detached menu saves the selected synthetic video only while the same control is authorized',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'umh-ks-menu-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:2}));
  const paths={dataRoot:path.join(root,'state'),downloadRoot:path.join(root,'out')};
  const content=await readFile(new URL('./fixtures/synthetic-grid.mp4',import.meta.url));
  const html=owner(shareTrigger)+portal(official);
  const {item}=await scan(html);
  assert.equal(item.contentId,work);
  assert.deepEqual(item.media,[{index:1,kind:'video',extension:'mp4',url:null}]);
  const requests=[];
  const options={paths,original:item,transfer:input=>downloadAsset({...input,fetchImpl:async u=>{
    requests.push(u.href);
    return new Response(content,{headers:{'content-type':'video/mp4','content-length':String(content.length)}});
  }})};
  const saved=await scan(html,options);
  assert.equal(saved.result.status,'completed');
  assert.equal(saved.receipts.length,1);
  const [receipt]=saved.receipts;
  assert.equal(receipt.status,'completed');
  assert.equal(receipt.bytes,content.length);
  assert.equal(receipt.sha256,createHash('sha256').update(content).digest('hex'));
  assert.deepEqual(await readFile(receipt.filePath),content);
  const revoked=await scan(owner(shareTrigger)+portal('作者不允许其他人下载'+official),options);
  assert.equal(revoked.result.reasonCode,'save_forbidden');
  assert.deepEqual(revoked.receipts,[]);
  const changed=await scan(owner(shareTrigger).replace(work,'Other')+portal(official),options);
  assert.equal(changed.result.status,'needs_action');
  assert.deepEqual(changed.receipts,[]);
  assert.deepEqual(requests,['https://cdn.kwaicdn.com/delivery?s=PRIVATE']);
  assert.ok(!(await readdir(root,{recursive:true})).some(n=>n.endsWith('.part')));
});
test('an explicit extensionless work download can declare its format, never an unlabeled player',async()=>{
  assert.equal((await scan(owner(official.replace('下载视频<br>到本地','下载到本地')))).result.status,'completed');
  for(const label of ['播放','复制视频地址','分享','']){
    assert.notEqual((await scan(owner(official.replace('下载视频<br>到本地',label)))).result.status,'completed');
  }
});
test('a detached control cannot change or share ownership and must stay expanded',async()=>{
  for(const body of [
    owner(shareTrigger)+portal(save)+'<div id="panel" role="menu"></div>',
    owner(shareTrigger)+portal(save)+'<article data-work-id="Other"><button aria-controls="panel">分享</button></article>',
    owner(shareTrigger)+'<article data-work-id="Other">'+portal(save)+'</article>',
    owner(shareTrigger)+portal('<div data-video-id="Other">'+save+'</div>'),
    owner(shareTrigger.replace('this.setAttribute(\'aria-expanded\',\'true\');',''))+portal(save),
    owner(shareTrigger)+portal('作者不允许其他人下载'+save)
  ])assert.notEqual((await scan(body)).result.status,'completed');
});
test('a share asset identified only by the actual URL cannot become the original',async()=>{
  for(const path of ['share/qrcode.png','share/qr-code_1.png','分享/二维码.png','poster.jpg','avatar.png']){
    const {result}=await scan(owner(save.replace('PRIVATE.png',path)));
    assert.notEqual(result.status,'completed',path);
  }
});
test('a visual line break and explicit ban for other people override an old file',async()=>{
  for(const notice of ['作者不允许其他人下载','作者已关闭作品下载权限','作者禁止他人保存本作品','仅允许在快手 App 内保存视频']){
    const {result}=await scan(owner(notice+save));
    assert.notEqual(result.status,'completed',notice);
  }
});
test('a new prompt or restriction takes precedence over a stale Kuaishou download',async()=>{
  for(const [notice,reason] of [
    ['请先登录快手','auth_required'],['登录后才能观看','auth_required'],
    ['请完成<br>滑块验证','challenge'],['访问过于频繁','rate_limited'],
    ['作者不允许其他用户下载本作品','save_forbidden']
  ]){
    const {result}=await scan(owner(notice+save));
    assert.equal(result.reasonCode,reason,notice);
  }
  // A voluntary sign-in button does not itself require an account.
  assert.equal((await scan(owner('<button>登录</button>'+save))).result.status,'completed');
});
test('a detached menu that is still filling cannot lend a partial selection',async()=>{
  const waiting=portal(official).replace('role="menu"','role="menu" aria-busy="true"');
  const {result}=await scan(owner(shareTrigger)+waiting);
  assert.equal(result.status,'needs_action');
});
for(const [name,extra] of [
  ['QR text',extraLink('保存二维码')],
  ['cover',extraLink('下载封面')],
  ['nested alt',extraLink('<img alt="分享二维码" width="24" height="24">')],
  ['conflicting label',extraLink('下载','aria-label="保存分享二维码"')],
  ['avatar title',extraLink('保存','title="头像" download')],
  ['poster file name',extraLink('下载','download="poster.jpg"')],
  ['QR file name',extraLink('','download="qr.png"')]
]){
  test('share assets never count as work files: '+name,async()=>{
    const {result,evidence}=await scan(owner(shareOnly+extra));
    assert.equal(result.reasonCode,'ks_share_visible');
    assert.equal(evidence.at(-1).ksLinks,0);
  });
}
test('share assets do not hide the actual work or grant a second file',async()=>{
  const {result,evidence}=await scan(owner(shareOnly+extraLink('保存二维码')+save));
  assert.equal(result.completeness,'complete');
  assert.equal(evidence.at(-1).ksLinks,1);
});
test('plain work filename remains a download even when it contains a partial word',async()=>{
  const {result}=await scan(owner(extraLink('','download="discover.jpg"')));
  assert.equal(result.status,'completed');
});
for(const [name,control] of [
  ['title','<button title="下载到本地"><svg width="16" height="16"></svg></button>'],
  ['icon link',extraLink('↓','aria-label="下载到本地"')]
]){
  test('additional accessible save hint never grants a file: '+name,async()=>{
    const {result,evidence}=await scan(owner(control));
    assert.equal(result.reasonCode,'ks_button_only');
    assert.equal(evidence.at(-1).ksLinks,0);
  });
}
for(const [notice,code] of [
  ['作者不允许<br>下载此作品','save_forbidden'],
  ['仅支持在快手App内下载','app_required'],
  ['仅支持在 快手 APP 内<br>保存','app_required']
]){
  test('explicit save restriction beats an old anchor: '+notice,async()=>{
    assert.equal((await scan(owner(notice+save))).result.reasonCode,code);
  });
}
test('work album indices on cards must survive DOM reordering',async()=>{
  const {result,evidence}=await scan(album('<div data-gallery-count="2">'+
    slot(2,picture(2))+slot(1,picture(1))+'</div>'));
  assert.equal(result.status,'completed');
  assert.equal(result.completeness,'complete');
  assert.equal(evidence.at(-1).ksLinks,2);
});
for(const [label,inside] of [
  ['second slot only',slot(2,picture(2))],
  ['missing last link',slot(1,picture(1))+slot(2,'')],
  ['last link disabled',slot(1,picture(1))+slot(2,picture(2).replace('<a ','<a aria-disabled="true" '))],
  ['nested declared total','<div data-media-count="2">'+picture(1)+'</div>'],
  ['disagreeing index',slot(2,picture(2).replace('<a ','<a data-media-index="1" '))],
  ['over limit',slot(1,picture(1))+slot(201,'')]
]){
  test('a visible save cannot hide an incomplete gallery: '+label,async()=>{
    const {result}=await scan(album(inside));
    assert.equal(result.reasonCode,'save_permission_unknown');
  });
}
test('a recommendation outside this gallery cannot change its count',async()=>{
  const {result}=await scan(owner(picture(1)+'<aside data-photo-id="Other">'+slot(3,picture(3))+'</aside>'));
  assert.equal(result.completeness,'complete');
});
test('late bound save at 3.5 seconds settles before publishing a verified count',async()=>{
  const {result,evidence}=await scan('<main></main><script>setTimeout(()=>document.querySelector("main").innerHTML='+
    JSON.stringify(owner(save))+',3500)</script>',{realWait:true});
  assert.equal(result.status,'completed');
  assert.equal(result.completeness,'complete');
  assert.equal(evidence.length,1);
  assert.equal(evidence[0].ksLinks,1);
  assert.ok(evidence[0].ksElapsedMs>=3400&&evidence[0].ksChecks<=10);
});
const popup=html=>menu.replace('<button ','<button onmouseenter="probe(\'hover\');this.nextElementSibling.hidden=false" ')+
  '<div role="menu" hidden>'+html+'</div>';
test('one hover reveals a work-bound download link, never a click',async()=>{
  const {result,hovers,evidence}=await scan(owner(popup(save)));
  assert.equal(result.status,'completed');
  assert.equal(hovers,1);
  assert.ok(evidence[0].ksMenus>0);
  assert.equal(evidence[0].ksLinks,1);
});
test('a denial revealed by the menu stops even when a valid link is present',async()=>{
  const {result,hovers}=await scan(owner(popup('作者禁止下载'+save)));
  assert.equal(result.reasonCode,'save_forbidden');
  assert.equal(hovers,1);
});
for(const [kind,denial] of [
  ['disabled button','<button disabled aria-label="作者禁止下载"></button>'],
  ['disabled link','<a href="#" aria-disabled="true" aria-label="作者禁止下载"></a>']
]){
  test('accessible denial on a visible '+kind+' blocks a stale link',async()=>{
    const {result,hovers}=await scan(owner(popup(denial+save)));
    assert.equal(result.reasonCode,'save_forbidden');
    assert.equal(hovers,1);
  });
}
test('a hidden or foreign disabled control does not revoke a different work',async()=>{
  const unrelated='<button disabled aria-label="作者禁止下载"></button>';
  const {result}=await scan(owner(save+'<div hidden>'+unrelated+'</div>')+
    '<div data-work-id="Other">'+unrelated+'</div>');
  assert.equal(result.status,'completed');
});
for(const [notice,code] of [['安全验证','challenge'],['请登录后查看','auth_required'],['请求过于频繁','rate_limited']]){
  test('menu barrier overrides the revealed link: '+code,async()=>{
    const {result,hovers}=await scan(owner(popup(notice+save)));
    assert.equal(result.reasonCode,code);
    assert.equal(hovers,1);
  });
}
test('switching to a different work and back during hover retires the result',async()=>{
  const body=popup(save).replace('this.nextElementSibling',
    "history.replaceState(null,'','/short-video/Other');history.replaceState(null,'','/short-video/"+work+"');this.nextElementSibling");
  const {result,hovers}=await scan(owner(body));
  assert.equal(hovers,1);
  assert.equal(result.reasonCode,'source_changed');
});
test('a menu opened outside the work cannot lend identity to a loose link',async()=>{
  const {result,hovers,evidence}=await scan(owner(menu.replace('<button ',
    '<button onmouseenter="probe(\'hover\');document.querySelector(\'aside\').hidden=false" '))+
    '<aside hidden role="menu">'+save+'</aside>');
  assert.equal(result.reasonCode,'ks_menu_only');
  assert.equal(hovers,1);
  assert.equal(evidence[0].ksUnbound,1);
  assert.equal(evidence[0].ksLinks,0);
});
for(const [kind,html,reason,expected] of [
  ['button',owner('<button>下载图片</button>'),'ks_button_only',{ksButtons:1,ksLinks:0,ksOwners:1}],
  ['menu',owner(menu),'ks_menu_only',{ksMenus:1,ksLinks:0}],
  ['unbound',save,'ks_unbound_save',{ksUnbound:1,ksOwners:0}],
  ['foreign','<div data-photo-id="Another">'+popup(save)+'</div>','save_permission_unknown',{ksMenus:0,ksUnbound:0}],
  ['hidden',owner('<button hidden>下载图片</button><button disabled>下载</button>'),'save_permission_unknown',{ksButtons:0}],
  ['busy',owner(save).replace('<section','<section aria-busy="true"'),'save_permission_unknown',{ksPage:'busy'}],
  ['ambiguous',owner(popup(save)+popup(save)),'ks_menu_only',{ksMenus:2}],
  ['busy-shell','<main aria-busy="true"></main>','save_permission_unknown',{ksPage:'ready',ksOwners:0}]
]){
  test('no transfer from '+kind+' evidence',async()=>{
    const {result,hovers,evidence}=await scan(html);
    assert.equal(result.reasonCode,reason);
    assert.equal(result.completeness,'partial');
    assert.equal(hovers,0);
    assert.equal(evidence.length,1);
    for(const [k,v] of Object.entries(expected))assert.equal(evidence[0][k],v);
  });
}
test('page summary is a closed bounded record, not arbitrary metadata',()=>{
  const row={ksPage:'ready',ksOwners:1,ksLinks:0,ksButtons:1,ksMenus:0,ksUnbound:0,ksChecks:10,ksElapsedMs:4700};
  assert.deepEqual(diagnosticEntry({...row,url,host:'twimg.com',path:url,failure:'PRIVATE'}),row);
  for(const patch of [{ksPage:'PRIVATE'},{ksMenus:-1},{ksChecks:11},{ksOwners:201},{ksLinks:0.5},
    {ksUnbound:true},{ksButtons:'1'},{ksElapsedMs:60001},{ksStage:'short'}])
    assert.equal(diagnosticEntry({...row,...patch}),null);
});

const empty={"ksView":"last","ksPlayers":0,"ksLoaded":0,"ksAreas":0,"ksImages":0,"ksShares":0,"ksOwned":0,"ksOther":0,"ksPhoto":0,"ksWork":0,"ksCompact":0,"ksVideo":0,"ksItem":0,"ksPermalinks":0,"ksCanonical":false,"ksText":false,"ksHover":false};
test('an empty parsed page is distinguishable from a player with no download permission',async()=>{
  const blank=await scan('<main></main><div hidden><video></video>'+menu+'</div>');
  assert.deepEqual(blank.views,[empty]);
  const shown=await scan('<main><article><video></video><button title="分享">↗</button></article></main>');
  assert.equal(shown.evidence[0].ksPage,'ready');
  assert.deepEqual(shown.views.at(-1),{...empty,ksPlayers:1,ksAreas:1,ksShares:1,ksText:true});
  assert.equal(shown.result.reasonCode,'ks_player_visible');
  assert.equal(shown.hovers,0);
});
test('unbound accessible share and save controls are visible but never grant permission',async()=>{
  const shown=await scan('<div role="button" aria-label="分享" style="width:20px;height:20px"></div>');
  assert.equal(shown.views.at(-1).ksShares,1);
  assert.equal(shown.result.reasonCode,'ks_share_visible');
  assert.equal(shown.hovers,0);
});
test('matching alternate markers and an official permalink are observations only',async()=>{
  const body='<link rel="canonical" href="'+url+'"><article data-photoid="'+work+'" data-video-id="'+work+
    '" data-item-id="'+work+'"><a href="/short-video/'+work+'">PRIVATE</a>'+
    '<a href="https://example.invalid/short-video/'+work+'">PRIVATE</a>'+popup(save)+save+'</article>';
  const {result,hovers,views}=await scan(body);
  assert.deepEqual(views.at(-1),{...empty,ksCompact:1,ksVideo:1,ksItem:1,ksPermalinks:1,
    ksCanonical:true,ksText:true,ksShares:1,ksAreas:1});
  assert.equal(result.reasonCode,'ks_unbound_save');
  assert.equal(hovers,0);
});
test('a recommendation menu cannot hide or supply the current work download',async()=>{
  const mine=popup('<a href="https://cdn.kwimgs.com/PRIVATE.mp4">下载到本地</a>');
  const {result,hovers,views}=await scan('<div data-photo-id="Other">'+popup(save)+'</div>'+owner(mine));
  assert.equal(result.status,'completed');
  assert.equal(hovers,1);
  const last=views.at(-1);
  assert.equal(last.ksShares,2);
  assert.equal(last.ksOwned,1);
  assert.equal(last.ksOther,1);
  assert.equal(last.ksWork,1);
  assert.equal(last.ksHover,true);
});
test('nested foreign work cannot provide a menu or a download via a matching inner marker',async()=>{
  for(const html of [popup(save),save]){
    const {result,hovers}=await scan('<article data-photo-id="Other">'+owner(html)+'</article>');
    assert.equal(result.reasonCode,'source_changed');
    assert.equal(hovers,0);
  }
});
test('alternate markers never lend their download or menu to the matching outer work',async()=>{
  for(const name of ['data-photoid','data-workid','data-item-id','data-video-id']){
    const {result,hovers,evidence,views}=await scan(owner('<article '+name+'="Other">'+popup(save)+save+'</article>'));
    assert.notEqual(result.status,'completed');
    assert.equal(hovers,0);
    assert.equal(evidence[0].ksLinks,0);
    assert.equal(views.at(-1).ksOther,1);
    assert.equal(views.at(-1).ksOwned,0);
  }
});
test('an icon menu with accessible title and a labelled save link is work scoped',async()=>{
  const html=popup('<a aria-label="下载到本地" href="https://cdn.kwimgs.com/PRIVATE.mp4"><svg width="16" height="16"></svg></a>')
    .replace('>分享</button>',' title="分享"><svg width="16" height="16"></svg></button>');
  const {result,hovers}=await scan(owner(html));
  assert.equal(result.status,'completed');
  assert.equal(hovers,1);
});
test('text alone, invisible players and offscreen recommendations are not rendered controls',async()=>{
  const {views}=await scan('<span>分享</span><video style="opacity:0"></video><div style="position:absolute;top:5000px">'+
    '<video></video>'+popup(save)+'</div>');
  assert.deepEqual(views,[{...empty,ksText:true}]);
});
test('a visible article and loaded large image do not require any player or share control',async()=>{
  const html='<article><img width="240" height="240" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22240%22 height=%22240%22/%3E"></article>';
  const {result,views}=await scan(html);
  assert.equal(result.reasonCode,'save_permission_unknown');
  assert.deepEqual(views.at(-1),{...empty,ksImages:1,ksAreas:1});
});
test('a rejected file host or a long document cannot erase an independent player observation',async()=>{
  for(const body of [owner(save.replace('cdn.kwimgs.com','example.invalid')),'x'.repeat(32001)]){
    const {result,views}=await scan('<video></video>'+body);
    assert.equal(result.reasonCode,'save_permission_unknown');
    assert.equal(views.at(-1)?.ksPlayers,1);
  }
});
test('a visible icon title denying downloads overrides an older link',async()=>{
  const {result,hovers}=await scan(owner('<button disabled title="作者禁止下载"><svg width="12" height="12"></svg></button>'+save));
  assert.equal(result.reasonCode,'save_forbidden');
  assert.equal(hovers,0);
});
test('transient rendered signals survive in a separate high water mark, never a permission',async()=>{
  const {result,views}=await scan(owner(popup('<span>PRIVATE</span>')).replace('this.nextElementSibling',
    "document.querySelector('video').remove();this.nextElementSibling")+'<video></video>');
  assert.equal(result.reasonCode,'ks_menu_only');
  assert.equal(views.find(row=>row.ksView==='peak').ksPlayers,1);
  assert.equal(views.at(-1).ksPlayers,0);
});
test('view evidence strictly filters metadata, rejects malformed records and stays under budget',()=>{
  assert.deepEqual(diagnosticEntry({...empty,url,title:'PRIVATE',path:url,host:'twimg.com'}),empty);
  for(const patch of [{ksView:'PRIVATE'},{ksPage:'ready'},{ksStage:'short'},{ksPlayers:-1},{ksImages:201},
    {ksShares:'0'},{ksLoaded:1},{ksOther:1},{ksText:1},{ksCanonical:'true'},{ksHover:null},{ksAreas:undefined}])
    assert.equal(diagnosticEntry({...empty,...patch}),null);
  const max=Object.fromEntries(Object.entries(empty).map(([key,v])=>[key,v===0?200:v]));
  max.ksOther=0;
  assert.deepEqual(diagnosticEntry(max),max);
  assert.ok(Buffer.byteLength(JSON.stringify(max))<=300);
});
