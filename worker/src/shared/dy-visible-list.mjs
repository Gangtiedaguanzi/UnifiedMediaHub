// Runs in the isolated page. Return only work identity, link kind and a title.
// The scanner rechecks its page/owner lease again before publishing each item.
export function douyinVisibleList({kind, subject, accountId, expectedSnapshot, maxAnchors, scroll}) {
  const refused = () => ({items:[], end:false, partialOnly:true, unparsed:true, scopeStatus:'refused'});
  const pending = () => ({items:[], end:false, scopeStatus:'not_ready'});
  const state = window[Symbol.for('UnifiedMediaHub.sourceObserver')];
  if (!state || state.platform !== 'douyin' || state.kind !== kind ||
      !['liked','saved','profile'].includes(kind) || !expectedSnapshot?.selected ||
      !/^[A-Za-z0-9_-]{1,200}$/.test(subject ?? '') || (kind !== 'profile' && accountId !== subject)) return refused();
  state.update(state.observer.takeRecords());
  const scope = state.observed;
  const here = new URL(location.href);
  if (state.documentId !== expectedSnapshot.documentId || state.generation !== expectedSnapshot.tabGeneration ||
      location.href !== expectedSnapshot.url || !scope.selected || !scope.listRoute ||
      !['https://www.douyin.com','https://douyin.com'].includes(here.origin) || here.username || here.password ||
      here.pathname.replace(/\/$/, '') !== '/user/' + subject) return refused();

  const excluded = 'aside,nav,dialog,[role="dialog"],[role="navigation"],[role="complementary"]';
  const rendered = elem => {
    if (!elem?.isConnected || !elem.getClientRects().length || elem.closest(excluded)) return false;
    let e = elem;
    for (let depth=0; e && depth<64; depth++, e=e.parentElement) {
      const css = getComputedStyle(e);
      if (e.hidden || e.inert || e.getAttribute('aria-hidden') === 'true' || css.display === 'none' ||
          ['hidden','collapse'].includes(css.visibility) || Number(css.opacity) === 0) return false;
    }
    return !e;
  };
  const panelSelector = '[role="tabpanel"]';
  let grid = scope.grid;
  if (!scope.named) {
    const panels = document.querySelectorAll(panelSelector);
    if (panels.length > 32) return refused();
    const visible = [...panels].filter(rendered);
    if (visible.length !== 1) return pending();
    grid = visible[0];
  }
  if (!rendered(grid) || (scope.target && !rendered(scope.target))) return refused();
  const panel = grid.closest(panelSelector);
  const controls = scope.target?.getAttribute('aria-controls');
  const owner = panel?.getAttribute('aria-labelledby');
  if ((controls && panel?.id !== controls && grid.id !== controls) ||
      (owner && !owner.trim().split(/\s+/).includes(scope.target?.id))) return refused();

  // Scrolling and the footer check must use the same list viewport.
  const viewport = () => {
    for (let e=grid; e; e=e.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight) return e;
    }
    return document.scrollingElement ?? document.documentElement;
  };
  if (scroll) {
    const scroller = viewport();
    // Even short virtual lists need overlapping views or entire rows can be skipped.
    if (scroller === document.scrollingElement) window.scrollBy(0, Math.max(1, innerHeight * 0.8));
    else scroller.scrollBy(0, Math.max(1, scroller.clientHeight * 0.8));
    return;
  }

  const cardSelector = 'a[href],.waterfall-videoCardContainer';
  const gridSelector = '[data-e2e="user-like-list"],[data-e2e="user-favorite-list"],[data-e2e="user-post-list"]';
  const belongs = elem => {
    if (!rendered(elem) || elem.closest(panelSelector) !== panel) return false;
    const owner = elem.closest(gridSelector);
    return !scope.named || owner === grid ||
      (kind === 'saved' && owner?.dataset.e2e === 'user-post-list' && owner.parentElement?.closest(gridSelector) === grid);
  };
  const parse = href => {
    let u;
    try { u = new URL(href, here); } catch { return; }
    if (!['https://www.douyin.com','https://douyin.com'].includes(u.origin) || u.username || u.password) return;
    const path = u.pathname.match(/^\/(video|note|slides)\/(\d{1,32})\/?$/);
    const modal = u.searchParams.getAll('modal_id');
    if (modal.length && (modal.length !== 1 || !/^\d{1,32}$/.test(modal[0]))) return;
    if (path && (!modal.length || modal[0] === path[2])) return {aweme_id:path[2], linkKind:path[1]};
    if (!path && modal.length && u.origin === here.origin && !u.searchParams.has('showSubTab') &&
        (u.pathname === '/' || u.pathname.replace(/\/$/, '') === '/user/' + subject)) return {aweme_id:modal[0]};
  };
  const cards = grid.querySelectorAll(cardSelector);
  const truncated = cards.length > maxAnchors;
  const found = new Map();
  const priority = kind => kind === 'note' || kind === 'slides' ? 2 : kind === 'video' ? 1 : 0;
  let unparsed = false;
  for (let i=0; i<Math.min(cards.length,maxAnchors); i++) {
    const el = cards[i];
    if (!belongs(el)) continue;
    const href = el.getAttribute('href');
    if (!href && el.querySelector('a[href]')) continue;
    const work = href && parse(href);
    if (!work) {
      if (!href || /\/(?:video|note|slides)\/|modal_id=/.test(href)) unparsed = true;
      continue;
    }
    const previous = found.get(work.aweme_id);
    if (!previous || priority(work.linkKind) > priority(previous.linkKind)) {
      found.set(work.aweme_id, {...work, desc:(el.innerText ?? '').trim().slice(0,1500)});
    }
  }
  // A finite stopping cue only. A hidden node or a card title is never a
  // footer. Even a genuine marker does not certify the first page or totals.
  let end = false;
  if (!truncated && !unparsed) {
    const walker = document.createTreeWalker(grid, NodeFilter.SHOW_TEXT);
    for (let i=0, node; i<20000 && (node=walker.nextNode()); i++) {
      if (!/^(?:(?:暂时)?没有更多(?:作品|内容)?|已经到底)[了啦]?[~～!！。.…]*$/.test(node.data.trim())) continue;
      const el = node.parentElement;
      if (el && !el.closest('a,button,li,article,script,style,template,.waterfall-videoCardContainer') && belongs(el)) {
        const scroller = viewport();
        end = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 1;
        break;
      }
    }
  }
  return {items:[...found.values()], end, truncated, unparsed, partialOnly:scope.named || found.size > 0, scopeStatus:'ready'};
}
