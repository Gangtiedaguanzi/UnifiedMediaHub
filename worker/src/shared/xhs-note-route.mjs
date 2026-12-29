// Keep the verified share in memory. A direct pasted international URL, a
// different note, or an untrusted object cannot grant this navigation scope.
const shares = new WeakMap();
const domestic = new Set(['www.xiaohongshu.com','xiaohongshu.com']);
const international = 'www.rednote.com';

function noteId(u) {
  if (!u || u.protocol!=='https:' || u.username || u.password || u.port) return null;
  const id=/^\/(?:discovery\/item|explore|search_result)\/([A-Za-z0-9_-]{1,128})\/?$/.exec(u.pathname)?.[1]
    ?? (domestic.has(u.hostname)?/^\/user\/profile\/[A-Za-z0-9_-]+\/([A-Za-z0-9_-]{1,128})\/?$/.exec(u.pathname)?.[1]:null);
  if(!id)return null;
  const ids=[...u.searchParams].filter(([k])=>/^(note_?id|item_?id)$/i.test(k));
  return ids.length>1 || ids.length===1 && ids[0][1]!==id ? null : id;
}

export function noteRedirectChain(start) {
  let pinned, previous, verified=false, trusted=true;
  return {
    allow(u,event) {
      const id=noteId(u);
      if(u.hostname===international) {
        if(!trusted||!pinned||!id||id!==pinned||event.request.method!=='GET'||
           !previous||previous!==event.redirectedRequestId)return false;
        verified=true;
      } else if(domestic.has(u.hostname)){
        if(pinned&&id!==pinned)return false;
        if(!id&&/^\/(?:discovery\/item|explore|search_result|user\/profile\/[^/]+)\//.test(u.pathname))return false;
        if(id)pinned=id;
      } else if(pinned)return false;
      trusted=trusted&&u.protocol==='https:'&&event.request.method==='GET'&&
        (previous ? previous===event.redirectedRequestId : u.href===start.href);
      previous=event.requestId;
      return true;
    },
    matches(u) {
      if(u.hostname===international)return verified&&noteId(u)===pinned;
      return !pinned||domestic.has(u.hostname)&&noteId(u)===pinned;
    },
    bind(source) {
      const landing=new URL(source.url);
      const unsigned=trusted&&pinned&&domestic.has(landing.hostname)&&!landing.searchParams.has('xsec_token');
      if(verified||unsigned)shares.set(source,{id:pinned,share:start.origin+start.pathname,verified});
      return source;
    }
  };
}
export function isVerifiedRednote(source,u) {
  const proof=shares.get(source);
  return proof?.verified===true&&u.hostname===international&&noteId(u)===proof.id;
}
export const publicNoteSource=source=>shares.get(source)?.share??source.url;
