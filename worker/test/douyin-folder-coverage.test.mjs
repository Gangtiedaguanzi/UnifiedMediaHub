import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {JSDOM} from '../../bridge/node_modules/jsdom/lib/api.js';

const bridge = createRequire(import.meta.url)('../../bridge/umh-douyin-bridge.user.js');
const meta = id => ({collects_id_str:id, collects_name:'Synthetic'});

function folder(t, named = false) {
  const dom = new JSDOM('<div class="parent-route-container"><aside><div id="chosen"></div></aside><section><div id="grid"></div></section></div>', {
    url:'https://www.douyin.com/user/self?showTab=favorite_collection&showSubTab=favorite_folder'
  });
  t.after(() => dom.window.close());
  const {document:d, location, HTMLElement} = dom.window;
  HTMLElement.prototype.getClientRects = function () { return this.hidden ? [] : [{}]; };
  const chosen = d.getElementById('chosen');
  const grid = d.getElementById('grid');
  chosen.__reactFiber$test = {memoizedProps:{active:true, id:'91', name:'Synthetic', total:3}};
  if (named) grid.__reactFiber$test = {memoizedProps:{currentFolder:meta('91')}};
  grid.parentElement.style.overflowY = 'auto';
  Object.defineProperties(grid.parentElement, {scrollHeight:{value:1200},clientHeight:{value:400}});
  function card(id, {inFolder, link, parent=grid} = {}) {
    const el = d.createElement(link ? 'a' : 'div');
    if (link) { el.href = '/note/' + id; if (link === 'normal') el.target = '_blank'; }
    const props = {awemeInfo:{awemeId:id, images:[{urlList:['https://v1.zjcdn.com/synthetic.jpg']}]}};
    if (inFolder) props.currentFolder = meta(inFolder);
    el.__reactFiber$test = {memoizedProps:props};
    parent.append(el);
    return el;
  }
  const read = (limit=20, sent=[]) => bridge.readPage(d, location, limit, 'saved_folder', undefined, undefined, undefined, sent);
  return {d, grid, card, read};
}
const ids = result => result.payload.items.map(row=>row.hrefId);

test('active folder recovers a linkless card with matching membership only inside the observed work rows', t => {
  const {d,grid,card,read} = folder(t);
  card('101',{link:'normal'});
  card('102',{inFolder:'91'});
  card('103',{link:'normal'});
  card('102',{inFolder:'91'});
  card('104',{inFolder:'92'});
  card('105');
  card('106',{inFolder:'91'}).hidden = true;
  card('107',{inFolder:'91',parent:d.querySelector('aside')});
  card('108',{inFolder:'91',parent:grid.parentElement});
  grid.append('没有更多了');
  const page = read();
  assert.deepEqual(ids(page),['101','102','103']);
  assert.equal(page.end,true);
  assert.deepEqual(ids(read(2)),['101','102']);
  assert.deepEqual(ids(read(2,['101','102'])),['103']);
});

test('a same-tab work link in an identified grid retains its position but cannot borrow a mismatched component', t => {
  const {card,read} = folder(t,true);
  card('101',{link:'normal'});
  card('102',{link:'same-tab'});
  card('103',{link:'normal'});
  card('104',{link:'same-tab'}).href = '/note/105';
  card('106',{link:'same-tab'}).href = 'https://example.invalid/note/106';
  card('107',{link:'same-tab',inFolder:'92'});
  assert.deepEqual(ids(read()),['101','102','103']);
});

test('a folder count by itself never authorizes adding a neighbouring component', t => {
  const {card,read} = folder(t);
  card('101',{link:'normal'});
  card('102');
  card('103',{link:'normal'});
  const page=read();
  assert.deepEqual(ids(page),['101','103']);
  assert.equal(page.end,false);
});

test('unresolved or oversized galleries do not start a separate restricted-video transfer', () => {
  const video={playAddr:['https://video-web-cn.douyin.com/synthetic/movie.mp4']};
  const image={urlList:['https://p3.douyinpic.com/synthetic.jpg']};
  const live={...image,video};
  for(const images of [[null],[live,null,image],[live,{}],[live,{...image,video:{}}],Array(201).fill(live)]) {
    assert.deepEqual(bridge.restrictedMedia({images,video}),[]);
  }
  assert.deepEqual(bridge.restrictedMedia({images:[live,image],video}),video.playAddr);
  assert.deepEqual(bridge.restrictedMedia({images:[],video}),video.playAddr);
});

test('a mounted footer below a short scrolling pane cannot stop loading or skip a row', t => {
  const {d,grid,card} = folder(t,true);
  const pane=grid.parentElement;
  pane.getBoundingClientRect = () => ({top:40,bottom:440,height:400});
  const marker=d.createElement('span');
  marker.textContent='没有更多了';
  marker.getBoundingClientRect=()=>({top:1220-pane.scrollTop,bottom:1240-pane.scrollTop,height:20});
  card('101',{link:'normal'});
  grid.append(marker);
  const read=action=>bridge.readPage(d,d.location,20,'saved_folder',action);
  assert.equal(read().footerReached,false);
  let step=0;
  pane.scrollBy=({top})=>{ step=top; };
  read('scroll');
  assert.ok(step>0 && step<pane.clientHeight);
  pane.scrollTop=800;
  assert.equal(read().footerReached,true);
  assert.equal(read().end,false);
});
