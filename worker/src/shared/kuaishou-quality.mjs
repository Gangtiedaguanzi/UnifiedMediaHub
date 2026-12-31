import {trustedKuaishouMedia} from './kuaishou-url.mjs';

// Only compare renditions of the work (or individual atlas slot) that the
// caller already identified. No alternate APIs, generated URLs or extra fetches.
const list=v=>Array.isArray(v)?v:[];
const num=(v,max)=> (typeof v==='number'||typeof v==='string'&&/^\d+(?:\.\d+)?$/.test(v))&&v>0&&v<=max?Number(v):0;
const integer=(v,max)=>{const n=num(v,max);return Number.isSafeInteger(n)?n:0};
const flag=v=>v!=null&&![false,0,'0','false'].includes(v);
const denied=v=>v!=null&&![true,1,'1','true'].includes(v);
function eligible(row,photo,id){
  if(!row||typeof row!=='object')return false;
  if([row.photoId,row.photo_id].some(v=>v!=null&&String(v)!==id&&String(v)!==String(photo.photoId)))return false;
  if([row.hidden,row.disabled,row.isHidden,row.isPreview,row.isThumbnail,row.previewOnly,row.isPaid,row.isVip,
      row.needLogin,row.needVerify,row.needPay,row.isPrivate,row.encrypted,row.isEncrypted,row.isDrm,row.drm,
      row.isRestricted,row.forbidDownload,row.disableDownload,row.downloadForbidden,row.isAudio].some(flag)||
     [row.allowDownload,row.canDownload,row.downloadable].some(denied))return false;
  return ![row.contentType,row.type,row.role,row.mimeType].some(v=>
    /^(?:audio|aac|mp3|opus|mp4a|preview|trial|thumbnail|cover|poster)/i.test(v))&&
    !/^(?:none|audio|aac|mp3|opus|mp4a)/i.test(row.videoCodec??'');
}

function candidate(url,kind){
  if(!trustedKuaishouMedia(url))return;
  const path=new URL(url).pathname;
  if(/(?:^|\/)(?:preview|trial|thumb(?:nail)?|poster|cover|avatar|qrcode)(?:[._/-]|$)/i.test(path))return;
  return (kind==='video'?/\.mp4$/i:/\.(?:jpe?g|png|webp|gif)$/i).exec(path)?.[0].slice(1).toLowerCase();
}

export function dimensions(row){
  const width=integer(row?.width??row?.w??row?.[0],65535);
  const height=integer(row?.height??row?.h??row?.[1],65535);
  return width&&height?{width,height}:{};
}

function ranked(row,url,index,kind){
  const extension=candidate(url,kind);
  if(!extension)return;
  const asset={url,index,kind,extension,...dimensions(row)};
  const {width=0,height=0}=asset;
  const bytes=integer(row.fileSize,Number.MAX_SAFE_INTEGER);
  if(bytes)asset.expectedBytes=bytes;
  // Use a declared tier only when there is no real pair of dimensions.
  // Kuaishou's numeric "quality" is a relative score, not a pixel count.
  const tier=integer(/^(\d{3,4})p$/i.exec(row.qualityType??'')?.[1],8640);
  const short=Math.min(width,height)||tier;
  const area=width*height;
  if(kind==='image')return {asset,score:[area,short,Number(row.isOriginal===true),bytes]};
  const fps=num(row.frameRate??row.fps,1000);
  if(fps)asset.fps=fps;
  const bitrate=num(row.avgBitrate??row.bitrate,1e9);
  const avc=Number(/^(?:avc|h264|avc1)$/i.test(row.videoCodec??''));
  return {asset,score:[short,area,fps,bitrate,bytes,avc]};
}

function best(variants){
  // Equal-quality mirrors retain the order supplied by the platform.
  return variants.sort((a,b)=>{
    for(let i=0;i<a.score.length;i++)if(a.score[i]!==b.score[i])return b.score[i]-a.score[i];
    return 0;
  })[0]?.asset;
}

export function bestVideo(photo,id){
  const formats=[],blocked=new Set();
  const resources=photo.videoResource?.json??photo.videoResource;
  const add=(rep,allowed)=>{
    if(!rep||typeof rep!=='object')return;
    const urls=[rep.url,...(typeof rep.backupUrl==='string'?[rep.backupUrl]:list(rep.backupUrl?.json??rep.backupUrl))];
    if(!allowed||!eligible(rep,photo,id)){
      for(const url of urls)if(typeof url==='string')blocked.add(url);
      return;
    }
    for(const url of urls){
      const option=ranked(rep,url,1,'video');
      if(option){formats.push(option);break;}
    }
  };
  for(const raw of [photo.manifest,photo.manifestH265,resources?.h264,resources?.hevc]){
    const manifest=raw?.json??raw;
    for(const group of list(manifest?.adaptationSet)){
      const allowed=eligible(raw,photo,id)&&eligible(manifest,photo,id)&&eligible(group,photo,id);
      for(const rep of list(group?.representation))add(rep,allowed);
    }
  }
  for(const file of list(photo.mainMvUrls))add(file,true);
  return best(formats.filter(({asset})=>!blocked.has(asset.url)));
}

export function bestPicture(slot,index,photo,id){
  if(!eligible(slot,photo,id))return;
  const options=[];
  for(const row of [slot,...list(slot.cdnUrls)]){
    if(!eligible(row,photo,id))continue;
    const option=ranked(row,row.url,index,'image');
    if(option)options.push(option);
  }
  return best(options);
}
