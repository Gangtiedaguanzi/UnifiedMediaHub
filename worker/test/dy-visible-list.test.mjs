import './fixtures/offline-network.mjs';
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { selectBrowser } from '../src/shared/installed-browser.mjs';
import { readListDom, scrollFeed, tabSnapshot } from '../src/shared/browser.mjs';
import { scanPage } from '../src/shared/scanner.mjs';

// Synthetic, in-memory pages. No cookie, user profile, real media or live page.
let browser;
before(async () => { browser = await chromium.launch({ headless: true, executablePath: selectBrowser().file }); });
after(async () => { await browser?.close(); });
const base = 'https://www.douyin.com/user/synthetic';
const labels = { liked: '喜欢', saved: '收藏', profile: '作品' };
const tabs = kind => '<div role="tablist">' + Object.entries(labels).map(([key, label]) =>
  `<button role="tab" aria-selected="${key === kind}">${label}</button>`).join('') + '</div>';
const liked = cards => `<div data-e2e="user-like-list">${cards}</div>`;
const link = path => `<a href="${path}">Synthetic</a>`;
const ids = result => result.items.map(x => x.aweme_id);
async function fixture(t, html, query = '?showTab=like') {
  const context = await browser.newContext({serviceWorkers:'block'});
  t.after(() => context.close());
  await context.route('**/*', route => route.request().isNavigationRequest() ?
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<body>' + html + '</body>' }) : route.abort());
  const page = await context.newPage();
  await page.goto(base + query);
  return page;
}
async function scope(page, kind = 'liked') {
  return { platform: 'douyin', kind, subject: 'synthetic', accountId: 'synthetic',
    expectedSnapshot: await tabSnapshot(page, 'douyin', kind) };
}
const read = async (page, opts) => readListDom(page, 'douyin', opts ?? await scope(page));

test('visible named list supersedes unrelated tabpanel and deduplicates typed links by work', async t => {
  const page = await fixture(t, tabs('liked') + '<div role="tabpanel">' + link('/video/999') + '</div>' +
    '<div hidden>' + liked(link('/video/998')) + '</div>' + liked(
      link('/note/101?tracking=synthetic-private') + link('/note/101') + link('/video/102') +
      link('/slides/103/') + link('/user/synthetic?modal_id=104') +
      '<div class="waterfall-videoCardContainer" href="/video/105">Card</div>'));
  const result = await read(page);
  assert.deepEqual(ids(result), ['101','102','103','104','105']);
  assert.deepEqual(result.items.slice(0,3).map(x => x.linkKind), ['note','video','slides']);
  assert.equal(result.partialOnly, true);
  assert.doesNotMatch(JSON.stringify(result), /synthetic-private/);
});

test('hidden, inert and out-of-scope content and unbound, conflicting or ambiguous links stay out', async t => {
  const bad = ['http://www.douyin.com/video/201','https://fake.invalid/video/202',
    'https://www.douyin.com:999/video/203','https://user:pass@www.douyin.com/video/204',
    '/note/205abc','/video/206/subpath','/video/207?modal_id=208','/video/209?modal_id=209&modal_id=209',
    '/user/other?modal_id=210','/search?modal_id=211','/note/212?modal_id=x'];
  const hidden = ['hidden','inert','aria-hidden="true"', 'style="opacity:0"', 'style="display:none"',
    'style="visibility:hidden"', 'role="dialog"', 'role="navigation"'].map((attr, i) =>
    `<div ${attr}>${link('/video/3'+i)}</div>`).join('');
  const page = await fixture(t, tabs('liked') + '<div role="tabpanel">' + liked(
    link('/video/200') + bad.map(link).join('') + hidden + '<aside>' + link('/video/399') + '</aside>') + '</div>');
  const result = await read(page);
  assert.deepEqual(ids(result), ['200']);
  assert.equal(result.unparsed, true);
});

test('nested post grid belongs to saved only and duplicate, missing or hidden active grids never fall back', async t => {
  const saved = '<section data-e2e="user-favorite-list"><div data-e2e="user-post-list">' +
    link('/note/400') + '</div></section>';
  const page = await fixture(t, tabs('saved') + saved, '?showTab=favorite_collection');
  assert.deepEqual(ids(await read(page, await scope(page, 'saved'))), ['400']);
  for (const named of [saved, liked('A') + liked('B'), '<div hidden>' + liked('A') + '</div>']) {
    const p = await fixture(t, tabs('liked') + '<div role="tabpanel">' + link('/video/401') + '</div>' + named);
    assert.deepEqual(ids(await read(p)), []);
  }
  const profile = await fixture(t, tabs('profile') + '<div role="tabpanel">' + saved + '</div>', '?showTab=post');
  assert.deepEqual(ids(await read(profile, await scope(profile, 'profile'))), []);
});

test('no tabs requires one visible named grid and one matching route, never a folder or a conflicting selection', async t => {
  const marker = liked(link('/video/501'));
  const page = await fixture(t, marker);
  const options = await scope(page);
  assert.equal(options.expectedSnapshot.selected, true);
  assert.deepEqual(ids(await read(page, options)), ['501']);
  for (const [html, query] of [[marker, ''], [marker, '?showTab=post'], [marker,'?showTab=like&showTab=like'],
    [marker, '?showTab=like&showSubTab=favorite_folder'], [marker, '?showTab=like&modal_id=502'],
    [tabs('profile') + marker], [marker + marker], ['<div aria-hidden="true">' + marker + '</div>']]) {
    const p = await fixture(t, html, query);
    const opts = await scope(p);
    assert.equal(opts.expectedSnapshot.selected, false);
    assert.deepEqual(ids(await read(p, opts)), []);
  }
});

test('stale, wrong-owner, wrong-kind and folder snapshots cannot publish from a visible grid', async t => {
  const page = await fixture(t, tabs('liked') + '<div role="tabpanel">' + liked(link('/video/600')) + '</div>');
  const opts = await scope(page);
  for (const override of [{accountId:'other'}, {subject:'other'}, {kind:'profile'},
    {expectedSnapshot:{...opts.expectedSnapshot, documentId:'other'}}]) {
    assert.deepEqual(ids(await read(page, {...opts, ...override})), []);
  }
  await page.evaluate(() => {
    const e = document.querySelector('[data-e2e]');
    e.dataset.e2e = 'user-post-list';
    e.dataset.e2e = 'user-like-list';
  });
  assert.ok((await scope(page)).expectedSnapshot.tabGeneration > opts.expectedSnapshot.tabGeneration);
  assert.deepEqual(ids(await read(page, opts)), []);
  const folder = await fixture(t, tabs('saved') +
    '<div role="tabpanel" data-e2e="user-favorite-list">' + link('/video/601') + '</div>',
    '?showTab=favorite_collection&showSubTab=favorite_folder');
  assert.deepEqual(ids(await read(folder, await scope(folder, 'saved'))), []);
});

test('a hidden footer, work caption or unlinked card cannot end a visible collection', async t => {
  const page = await fixture(t, tabs('liked') + '<div role="tabpanel">' + liked(
    '<a href="/note/701"><span>没有更多了</span></a><p style="opacity:0">没有更多了</p>') + '</div>');
  assert.equal((await read(page)).end, false);
  await page.evaluate(() => document.querySelector('[data-e2e]').insertAdjacentHTML('beforeend','<p>没有更多了</p>'));
  assert.equal((await read(page)).end, true);
  await page.evaluate(() => document.querySelector('[data-e2e]').insertAdjacentHTML('beforeend','<div class="waterfall-videoCardContainer">Card</div>'));
  const result = await read(page);
  assert.equal(result.end, false);
  assert.equal(result.unparsed, true);
});

test('scrolling follows the active grid rather than the first tabpanel, and stale snapshots do not move it', async t => {
  const boxes = '<div role="tabpanel" id="other" style="height:70px;overflow:auto"><div style="height:500px">Other</div></div>' +
    '<div id="feed" style="height:80px;overflow:auto">' + liked('<div style="height:500px">' + link('/video/801') + '</div>') + '</div>';
  const page = await fixture(t, tabs('liked') + boxes);
  const opts = await scope(page);
  await scrollFeed(page, opts);
  const positions = () => page.evaluate(() => ['feed','other'].map(id => document.getElementById(id).scrollTop));
  const first = await positions();
  assert.ok(first[0] > 0);
  assert.equal(first[1], 0);
  await page.evaluate(() => document.querySelector('[data-e2e]').setAttribute('aria-hidden','true'));
  await scrollFeed(page, opts);
  assert.deepEqual(await positions(), first);
});

test('scanner keeps only unique visible works across grid growth and never promises an exhaustive list', async t => {
  const page = await fixture(t, liked(link('/note/901') + link('/video/902')));
  const items = [];
  const result = await scanPage(page, {
    source: {platform:'douyin',kind:'liked',url:page.url(),accountId:'synthetic'},
    navigate:false, maxRounds:3, waitMs:5, emit:async(type,payload) => {
      if (type === 'item') items.push(payload.item);
      if (type === 'progress') await page.evaluate(() => document.querySelector('[data-e2e]')
        .insertAdjacentHTML('beforeend','<a href="/video/902">duplicate</a><a href="/video/903">next</a>'));
    }
  });
  assert.deepEqual(items.map(x => x.contentId), ['901','902','903']);
  assert.ok(items.every(x => !x.mediaResolved && !x.media.length));
  assert.equal(result.completeness, 'partial');
});

// A virtual feed can mount its footer before the rows in the middle exist.
// Replace the single rendered card synchronously on every real scroll step.
for (const [kind,tab,marker] of [
  ['liked','like','user-like-list'], ['saved','favorite_collection','user-favorite-list'], ['profile','post','user-post-list']
]) test(kind+' waits for the actual scroll boundary before trusting a mounted footer', async t => {
  const page = await fixture(t, tabs(kind) + '<div id="feed" style="height:200px;overflow-y:auto">' +
    '<section data-e2e="'+marker+'"><div style="height:576px">'+link('/note/901')+
    '</div><div style="height:24px">没有更多了</div></section></div>', '?showTab='+tab);
  await page.evaluate(() => {
    const feed = document.getElementById('feed');
    const advance = feed.scrollBy.bind(feed);
    feed.scrollBy = (...args) => {
      advance(...args);
      const index = Math.floor(feed.scrollTop / feed.clientHeight);
      feed.querySelector('a').href = '/note/' + (901 + index);
    };
  });
  const works = [];
  const result = await scanPage(page, {
    source:{platform:'douyin',kind,url:page.url(),accountId:'synthetic'},
    navigate:false,maxRounds:8,waitMs:5,
    emit:async(type,payload) => { if (type === 'item') works.push(payload.item.contentId); }
  });
  assert.deepEqual(works,['901','902','903']);
  assert.equal((await read(page, await scope(page,kind))).end,true);
  assert.equal(result.completeness,'partial');
});

test('same-grid video fallback cannot mask a visible note or slides link',async t=>{
  const page=await fixture(t,tabs('liked')+liked(
    link('/video/201')+link('/note/201')+link('/slides/202')+link('/video/202')+
    link('/video/203')+link('/slides/203')));
  const result=await read(page);
  assert.deepEqual(result.items.map(i=>[i.aweme_id,i.linkKind]),[['201','note'],['202','slides'],['203','slides']]);
});
