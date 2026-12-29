import './fixtures/offline-network.mjs';
import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {selectBrowser} from '../src/shared/installed-browser.mjs';
import {scanXhsFolderMembers} from '../src/shared/xhs-folder-members.mjs';

const source = {platform:'xiaohongshu', kind:'saved_folder', accountId:'fixture_owner',
  folderId:'fixture_board', url:'https://www.xiaohongshu.com/user/profile/fixture_owner?tab=fav', maxItems:100};
const rows = (count, start=1) => Array.from({length:count}, (_,i) =>
  ({noteId:'note_'+(start+i), xsecToken:'fixture_'+(start+i)}));
const first = {notes:rows(50), hasMore:true, cursor:'p1'};
const second = {notes:rows(1,51), hasMore:false, cursor:''};
let browser;
before(async()=>{browser=await chromium.launch({headless:true, executablePath:selectBrowser().file});});
after(async()=>{await browser?.close();});

// Only a normal scroll by the scanner can trigger the fixture's next page.
// No platform response body or credentials are needed for these tests.
async function fixture(t,{initial=first, pages=[second], total}={}){
  const context=await browser.newContext({serviceWorkers:'block'});
  t.after(()=>context.close());
  const requests=[], cursors=[];
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    requests.push(url.pathname);
    const html=body=>route.fulfill({contentType:'text/html; charset=utf-8',body:'<body>'+body+'</body>'});
    if(url.pathname.startsWith('/user/profile/')){
      const state={board:{userBoardList:{_rawValue:[{id:source.folderId,name:'Synthetic',total}]}}};
      return html('<div class="xhs-user-page-primary-tabs"><div class="reds-tab-item">笔记</div>'+
        '<div class="reds-tab-item active">收藏</div></div><script>window.__INITIAL_STATE__='+JSON.stringify(state)+'</script>');
    }
    if(url.pathname==='/board/fixture_board'){
      const map={fixture_board:initial,another:{notes:[{noteId:'unrelated'}]}};
      return html('<div id="feed" style="height:3000px"></div><script>'+
        'window.__INITIAL_STATE__='+JSON.stringify({board:{boardFeedsMap:{_rawValue:map}}})+';'+
        'const pages='+JSON.stringify(pages)+';'+String.raw`
        const entry=window.__INITIAL_STATE__.board.boardFeedsMap._rawValue.fixture_board;
        window.addEventListener('scroll',async()=>{
          if(window.scrollY+innerHeight<document.documentElement.scrollHeight-1)return;
          const next=pages.shift();
          if(!next)return;
          const query=new URLSearchParams({board_id:next.boardId??'fixture_board',num:'50',cursor:next.input??entry.cursor});
          if(!next.noRequest){
            const response=await fetch((next.origin??'https://edith.xiaohongshu.com')+'/api/sns/web/v1/board/note?'+query);
            if(!response.ok)return;
          }
          if(next.leave)history.replaceState({},'','/board/another');
          if(next.challenge)document.body.append('请完成安全验证');
          if(next.replace)entry.notes[0].noteId='replacement';
          entry.notes.push(...next.notes);
          entry.hasMore=next.hasMore;
          entry.cursor=next.cursor;
          document.querySelector('#feed').style.height=(document.documentElement.scrollHeight+2000)+'px';
        });
        </script>`);
    }
    if(url.pathname==='/api/sns/web/v1/board/note'){
      const next=pages[cursors.length];
      cursors.push(url.searchParams.get('cursor'));
      return route.fulfill({status:next?.status??200,headers:{'access-control-allow-origin':'*'},body:'{}'});
    }
    return route.abort();
  });
  const page=await context.newPage();
  const events=[], ids=[];
  const run=(options={})=>scanXhsFolderMembers(page,{
    source, hydrationMs:1000, verifyAccount:async()=>({accountId:source.accountId}),
    emit:async(type,payload)=>{events.push({type,...payload});if(type==='item')ids.push(payload.item.contentId);},
    ...options,
  });
  return {page,run,events,ids,requests,cursors};
}

for(const n of [49,50,51])test('explicit board scan keeps '+n+' verified rows, never claims all history',async t=>{
  const f=await fixture(t,{initial:n>50?first:{notes:rows(n),hasMore:false},total:n});
  const result=await f.run();
  assert.equal(result.status,'completed');
  assert.equal(result.completeness,'partial');
  assert.deepEqual(f.ids,rows(n).map(r=>r.noteId));
  assert.deepEqual(f.cursors,n>50?['p1']:[]);
  assert.equal(f.events.some(e=>e.item?.mediaResolved||e.item?.media?.length),false);
  assert.ok(!f.requests.some(p=>p.startsWith('/explore/')));
});
test('two appends preserve order and deduplicate overlapping boundaries',async t=>{
  const f=await fixture(t,{pages:[{notes:rows(5,50),hasMore:true,cursor:'p2'},{...second,notes:rows(2,54)}]});
  const result=await f.run();
  assert.equal(result.completeness,'partial');
  assert.deepEqual(f.cursors,['p1','p2']);
  assert.deepEqual(f.ids,rows(55).map(r=>r.noteId));
});
test('the alternate trusted API origin can append a verified page',async t=>{
  const f=await fixture(t,{pages:[{...second,origin:'https://webapi.rednote.com'}]});
  const result=await f.run();
  assert.equal(result.completeness,'partial');
  assert.deepEqual(f.ids,rows(51).map(r=>r.noteId));
  assert.deepEqual(f.cursors,['p1']);
});
for(const cap of [0,49,50,51])test('member cap '+cap+' bounds scrolling and publication',async t=>{
  const f=await fixture(t,{pages:[{notes:rows(5,51),hasMore:true,cursor:'p2'}]});
  const result=await f.run({source:{...source,maxItems:cap}});
  assert.equal(result.reasonCode,'item_limit');
  assert.equal(f.ids.length,cap||50);
  assert.equal(f.cursors.length,cap>50?1:0);
});
test('download preflight stops scrolling at the selection and forwards only selected members',async t=>{
  const f=await fixture(t,{pages:[{notes:rows(3,51),hasMore:true,cursor:'p2'},second]});
  const result=await f.run({requiredIds:['note_2','note_51']});
  assert.equal(result.status,'completed');
  assert.deepEqual(f.cursors,['p1']);
  assert.deepEqual(f.ids,['note_2','note_51']);
});
test('an append straddling 1000 never drops the accepted set or reads beyond the budget',async t=>{
  const f=await fixture(t,{initial:{...first,notes:rows(990)},pages:[{...second,notes:rows(30,991)}]});
  const result=await f.run({source:{...source,maxItems:1000},requiredIds:['note_1','note_1000','note_1001']});
  assert.equal(result.status,'completed');
  assert.equal(result.reasonCode,'item_limit');
  assert.deepEqual(f.ids,['note_1','note_1000']);
  assert.deepEqual(f.cursors,['p1']);
});
test('mismatched account after append retires all rows before publication',async t=>{
  const f=await fixture(t);
  let checks=0;
  const result=await f.run({verifyAccount:async()=>({accountId:++checks===3?'other':source.accountId})});
  assert.deepEqual(f.cursors,['p1']);
  assert.equal(result.reasonCode,'auth_required');
  assert.deepEqual(f.ids,[]);
});
test('a previously visited cursor stops the next append without throwing away earlier pages',async t=>{
  const f=await fixture(t,{pages:[
    {notes:rows(5,51),hasMore:true,cursor:'p2'},
    {notes:rows(5,56),hasMore:true,cursor:'p1'},
    second
  ]});
  const result=await f.run();
  assert.deepEqual(f.cursors,['p1','p2']);
  assert.equal(result.reasonCode,'scan_boundary');
  assert.deepEqual(f.ids,rows(55).map(r=>r.noteId));
});
for(const [name,page] of Object.entries({
  repeated:{notes:rows(50),hasMore:true,cursor:'p2'},
  cursorLoop:{...second,hasMore:true,cursor:'p1'},
  wrongInput:{...second,input:'old'},
  differentBoard:{...second,boardId:'another'},
  differentOrigin:{...second,origin:'https://webapi.rednote.com.untrusted.invalid'},
  unobserved:{...second,noRequest:true},
  invalidCursor:{...second,cursor:[]},
  missingMarker:{...second,hasMore:undefined},
  serverError:{...second,status:503},
}))test('pagination keeps only verified members after '+name,async t=>{
  const f=await fixture(t,{pages:[page,second]});
  const result=await f.run();
  assert.equal(result.completeness,'partial');
  assert.equal(result.reasonCode,'scan_boundary');
  assert.deepEqual(f.ids,rows(50).map(r=>r.noteId));
  assert.ok(f.cursors.length<=1);
});
for(const [name,next,code] of [
  ['source change',{...second,leave:true},'folder_unverified'],
  ['mutated prefix',{...second,replace:true},'folder_unverified'],
  ['rate limit',{...second,status:429},'rate_limited'],
  ['challenge',{...second,challenge:true},'challenge'],
])test('pagination halts before publication on '+name,async t=>{
  const f=await fixture(t,{pages:[next]});
  const result=await f.run();
  assert.equal(result.status,'needs_action');
  assert.equal(result.reasonCode,code);
  assert.deepEqual(f.ids,[]);
  assert.equal(f.cursors.length,1);
});
test('board count mismatch without a usable cursor is an explicit scan boundary',async t=>{
  const f=await fixture(t,{initial:{notes:rows(49),hasMore:false},total:55});
  assert.equal((await f.run()).reasonCode,'scan_boundary');
  assert.equal(f.ids.length,49);
  assert.deepEqual(f.cursors,[]);
});
test('contradictory page flags allow initial metadata only without any scroll request',async t=>{
  const f=await fixture(t,{initial:{...first,has_more:false}});
  assert.equal((await f.run()).reasonCode,'scan_boundary');
  assert.equal(f.ids.length,50);
  assert.deepEqual(f.cursors,[]);
});
test('cancellation during an append retires page and publishes no late rows',async t=>{
  const f=await fixture(t);
  const controller=new AbortController(), reason=new Error('cancel folder');
  f.page.on('request',request=>{if(request.url().includes('/v1/board/note'))controller.abort(reason);});
  await assert.rejects(f.run({signal:controller.signal}),error=>error===reason);
  assert.ok(f.page.isClosed());
  assert.deepEqual(f.ids,[]);
});
