// Canonical bridge projection schema. root/author/image/video are object
// field paths; url repeats recursively through objects/arrays to depth6.
// Keep the standalone userscript copy identical (structural/runtime tests).
export const DOUYIN_BRIDGE_FIELDS={
 root:['aweme_id','awemeId','desc','create_time','createTime','authorInfo','author','images','video'],
 author:['secUid','sec_uid','nickname'],
 image:['urlList','url_list','downloadUrlList','download_url_list','src','url','urlDefault','urlPre','video'],
 liveVideo:['playAddr','playApi','play_addr','urlList','url_list','downloadUrlList','download_url_list','src','url','urlDefault','urlPre'],
 video:['playAddr','playApi','play_addr','cover','urlList','url_list','downloadUrlList','download_url_list','src','url','urlDefault','urlPre'],
 url:['urlList','url_list','downloadUrlList','download_url_list','src','url','urlDefault','urlPre'],
};
export function pruneDouyinForBridge(raw,spec=DOUYIN_BRIDGE_FIELDS){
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
export function id(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(value)
    ? value
    : Number.isSafeInteger(value) && value >= 0
      ? String(value)
      : null;
}
export function url(value, base) {
  try {
    const u = new URL(value, base);
    return ["http:", "https:"].includes(u.protocol) &&
      !u.username &&
      !u.password
      ? u.href
      : null;
  } catch {
    return null;
  }
}
function urls(v, depth = 0) {
  if (depth > 6 || v == null) return [];
  if (typeof v === "string") return url(v) ? [v] : [];
  if (Array.isArray(v))
    return v.slice(0, 100).flatMap((x) => urls(x, depth + 1));
  for (const k of DOUYIN_BRIDGE_FIELDS.url)
    if (v[k]) {
      const result = urls(v[k], depth + 1);
      if (result.length) return result;
    }
  return [];
}
function asset(list, kind, u, extra = {}) {
  let ext;
  try {
    ext = new URL(u).pathname.match(/\.([a-zA-Z0-9]{1,5})$/)?.[1];
  } catch {}
  list.push({
    index: list.length + 1,
    kind,
    url: u ?? null,
    extension: ext ?? (kind === "video" ? "mp4" : "jpg"),
    ...extra,
  });
}
const secondsDate=v=>Number.isSafeInteger(v)&&v>0&&v<=2147483647?new Date(v*1000).toISOString():undefined;
const millisecondsDate=v=>Number.isSafeInteger(v)&&v>=946684800000&&v<=4102444800000?new Date(v).toISOString():undefined;
const text = (x) => (typeof x === "string" ? x.slice(0, 1500) : "");
export function normalizeDouyin(raw) {
  const value=v=>typeof v==='string'&&v.startsWith('$')?undefined:v;
  const cid = id(value(raw?.aweme_id)??value(raw?.awemeId));
  if (!cid) return null;
  const object=v=>v&&typeof v==='object'&&!Array.isArray(v)?v:undefined;
  const author=object(raw.authorInfo)??object(raw.author);
  const authorId = id(value(author?.secUid)??value(author?.sec_uid)??value(raw.author?.sec_uid));
  const images=Array.isArray(raw.images)?raw.images:[];
  const media = [];
  // Douyin lists each video on more than one CDN line. The first is used; the next two are kept
  // because one line can crawl at a few KB/s from a given network while another is fast.
  const lines = (v) => {const list=[urls(value(v?.playAddr)),urls(value(v?.playApi)),urls(value(v?.play_addr)??v)].find(l=>l.length)??[];return [...new Set(list)];};
  const video = (list, v) => {const all=lines(v);asset(list,"video",all[0],all.length>1?{alternates:all.slice(1,3)}:{});};
  // A gallery is atomic. Keep missing positions, and never publish a capped
  // prefix or turn an unreadable gallery into its top-level video.
  if (images.length <= 200) {
    for (const img of images) {
      const picture = object(img);
      asset(media, "image", urls(picture)[0]);
      if (object(picture?.video)) video(media, picture.video);
    }
  }
  if (!images.length && object(raw.video)) video(media, raw.video);
  const mediaResolved = media.length > 0 && media.every(m => m.url);
  return {
    key: `douyin:${cid}`,
    platform: "douyin",
    contentId: cid,
    sourceUrl: `https://www.douyin.com/${images.length ? "note" : "video"}/${cid}`,
    title: text(value(raw.desc)),createdAt:secondsDate(value(raw.create_time)??value(raw.createTime)),
    author: text(value(author?.nickname)),
    ...(authorId ? { authorUrl: `https://www.douyin.com/user/${authorId}` } : {}),
    thumbnailUrl: urls(value(raw.video?.cover) ?? images[0])[0] ?? null,
    media,
    mediaResolved,
    selected: !images.length || mediaResolved,
  };
}

const xhsImageLimit = 200;

function xhsStill(img, imageUrls) {
  const info = img?.infoList ?? img?.info_list;
  const rows = Array.isArray(info) ? info : [];
  const scene = x => x?.imageScene ?? x?.image_scene;
  const previews = new Set(urls([img?.urlPre, img?.url_pre]));
  for (const row of rows) {
    if (scene(row) === "WB_PRV") for (const link of urls(row)) previews.add(link);
  }
  for (const link of previews) imageUrls.add(link);
  // A preview-only URL does not establish that we have the original image.
  const normal = urls(img?.urlDefault ?? img?.url_default)[0];
  if (normal) return normal;
  const notPreview = link => !previews.has(link);
  return urls(img).find(notPreview) ??
    urls(rows.find(x => scene(x) === "WB_DFT"))[0] ??
    urls(rows.find(x => x && !scene(x))).find(notPreview);
}

function xhsVideoUrl(video, imageUrls, fallbackStream) {
  // Do not pass the whole image (or a video's preview fields) to urls().
  const poster = urls(video?.cover)[0];
  const valid = candidate => candidate !== poster && candidate !== video?.urlPre && !imageUrls.has(candidate) &&
    !/\.(?:jpe?g|png|webp|gif|avif|heic|bmp|svg)$/i.test(new URL(candidate).pathname);
  const direct = typeof video === "string" ? video :
    [video?.url, video?.src, video?.urlList, video?.url_list];
  const source = urls(direct).find(valid) ??
    urls(video?.urlDefault).find(link => valid(link) && /\.(?:mp4|mov|webm|m4v)$/i.test(new URL(link).pathname));
  if (source) return source;

  // Both stream.h264[] and regrouped EF* renditions represent a single clip.
  const stream = video?.media?.stream ?? video?.stream ?? fallbackStream;
  const candidates = [];
  let remaining = 50;
  for (const [group, list] of Object.entries(stream && typeof stream === "object" ? stream : {})) {
    if (!Array.isArray(list)) continue;
    for (const rendition of list.slice(0, remaining)) {
      const link = urls(rendition?.masterUrl ?? rendition?.master_url).find(valid) ??
        urls(rendition?.backupUrls ?? rendition?.backup_urls).find(valid);
      if (link) candidates.push({
        link,
        avc: String(rendition.videoCodec ?? rendition.video_codec ?? group).toLowerCase() === "h264",
        height: Number(rendition.height) || 0,
      });
    }
    remaining -= list.length;
    if (remaining <= 0) break;
  }
  if (candidates.length)
    return candidates.sort((a, b) => b.avc - a.avc || b.height - a.height)[0].link;
  const origin = video?.originVideoKey ?? video?.consumer?.originVideoKey;
  if (typeof origin === "string" && /^[A-Za-z0-9_/-]+$/.test(origin))
    return `https://sns-video-bd.xhscdn.com/${origin}`;
}

function xhsDetailMedia(note, media, cover, type) {
  const images = note.imageList ?? note.image_list ?? [];
  if (!Array.isArray(images)) return false;
  const entries = images.slice(0, xhsImageLimit);
  const imageUrls = new Set([cover]);
  const stills = entries.map(img => xhsStill(img, imageUrls));
  for (const still of stills) if (still) imageUrls.add(still);
  const hasVideo = type === "video" || !!note.video;
  const motion = [];
  for (const [i, img] of entries.entries()) {
    const live = img?.livePhoto ?? img?.live_photo;
    const hasStream = img?.stream && typeof img.stream === "object" &&
      Object.values(img.stream).some(list => Array.isArray(list) && list.length > 0);
    const companion = img?.video || live || hasStream;
    const index = i + 1;
    // Exclude only a confirmed duplicate poster. A mixed post can contain
    // independent stills, even when the top-level video has not loaded yet.
    if (!companion && hasVideo && cover && stills[i] === cover) continue;
    asset(media, "image", stills[i], { index });
    if (companion) {
      // Preserve existing image slots 1..200 and the old main video N+1.
      // Reserve 202..401 by *image position*, including missing motion URLs.
      asset(motion, "video", xhsVideoUrl(companion, imageUrls, img.stream), {
        index: xhsImageLimit + 1 + index,
      });
    }
  }
  if (hasVideo) {
    const main = xhsVideoUrl(note.video, imageUrls);
    // A repeated signed URL is the same file. Preserve the paired motion
    // index and never treat two missing URLs as a match.
    if (!main || !motion.some(m => m.url === main))
      asset(media, "video", main, { index: entries.length + 1 });
  }
  media.push(...motion);
  return images.length <= xhsImageLimit && media.length > 0 && media.every(m => m.url);
}

export function normalizeXhs(raw, detail = false) {
  const n = raw?.note_card ?? raw?.noteCard ?? raw;
  if (!n) return null;
  const authorId = id(n.user?.user_id ?? n.user?.userId);
  const cid = id(
    raw?.note_id ?? raw?.noteId ?? raw?.id ?? n?.note_id ?? n?.noteId,
  );
  if (!cid) return null;
  // Feed envelopes may be the only source of the work ID and video type.
  // Refuse to attach a nested card belonging to another note.
  if (detail && n !== raw && [raw.note_id,raw.noteId,raw.id,n.note_id,n.noteId,n.id]
    .some(value => value != null && id(value) !== cid)) return null;
  const media = [];
  const thumbnailUrl = urls(n.cover)[0] ?? urls(n.video?.cover)[0] ?? null;
  const mediaResolved = detail && xhsDetailMedia(n, media, thumbnailUrl, raw.type === 'video' ? 'video' : n.type);
  const token = raw.xsec_token ?? raw.xsecToken ?? n.xsec_token;
  const source = new URL(`https://www.xiaohongshu.com/explore/${cid}`);
  if (typeof token === "string" && token.length < 4096) {
    source.searchParams.set("xsec_token", token);
    source.searchParams.set("xsec_source", "pc_user");
  }
  return {
    key: `xiaohongshu:${cid}`,
    platform: "xiaohongshu",
    contentId: cid,
    sourceUrl: source.href,
    createdAt:millisecondsDate(n.time),
    title: text(n.display_title ?? n.displayTitle ?? n.title),
    author: text(n.user?.nickname),
    ...(authorId ? { authorUrl: `https://www.xiaohongshu.com/user/profile/${authorId}` } : {}),
    thumbnailUrl,
    media,
    mediaResolved,
    selected: true,
  };
}
