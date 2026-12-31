import {trustedKuaishouMedia} from './kuaishou-url.mjs';
import {bestPicture,bestVideo,dimensions} from './kuaishou-quality.mjs';
import {ActionRequired} from './source-resolution.mjs';

const stop=code=>{throw new ActionRequired(code,code)};
const nonempty=s=>typeof s==='string'&&s.length>0;
const numeric=v=>Number.isSafeInteger(v)&&v>0||typeof v==='string'&&/^[1-9]\d{0,19}$/.test(v);
const yes=v=>[true,1,'true','1'].includes(v);
const no=v=>[false,0,'false','0'].includes(v);

function restrictions(obj){
  if(!obj||typeof obj!=='object')return;
  for(const [key,value] of Object.entries(obj)){
    const name=key.replaceAll('_','').toLowerCase();
    if(['needlogin','loginrequired'].includes(name)&&!no(value))stop('auth_required');
    if(['needverify','needcaptcha'].includes(name)&&!no(value))stop('challenge');
    if(['candownload','allowdownload','downloadable','allowdownloadvideo','allowedtosave','allowsave','cansave','downloadallowed'].includes(name)&&!yes(value))
      stop('save_forbidden');
    if(['forbiddownload','disabledownload','isdownloadforbidden','downloadforbidden','downloadblocked','downloadrestricted',
        'nodownload','downloadonlyinapp','downloadeny','downloaddeny','photodownloaddeny','forbidsave','disablesave',
        'ispaid','needpay','isprivate','isrestricted','encrypted','isdrm'].includes(name)&&!no(value))stop('save_forbidden');
  }
}

// Only the initial JSON in the same-work HTTPS document. Never execute page code,
// ask a resolver service, read browser credentials or traverse recommendations.
export function shareMedia(html,id){
  if(!html||html.length>2_000_000)return;
  let data;
  for(const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/ig)){
    const body=match[1].trim();
    if(!/^window\.INIT_STATE\s*=/.test(body))continue;
    if(data||body.length>512_000)stop('save_permission_unknown');
    try{data=JSON.parse(body.replace(/^window\.INIT_STATE\s*=\s*/,'').replace(/;\s*$/,''))}
    catch{stop('save_permission_unknown')}
  }
  if(!data||typeof data!=='object'||Array.isArray(data))return;
  const roots=Object.values(data).filter(obj=>obj&&typeof obj==='object');
  const works=roots.filter(obj=>obj.photo);
  if(!works.length)return;
  if(works.length!==1)stop('source_changed');
  const work=works[0],p=work.photo;
  if(!['VIDEO','HORIZONTAL_ATLAS','VERTICAL_ATLAS'].includes(p.photoType))return;
  restrictions(work);
  for(const obj of [p,p.permission,p.permissions,p.downloadInfo,p.photoMeta])restrictions(obj);
  if(String(work.result)!=='1'||String(p.photoStatus)!=='0'||!nonempty(p.share_info)||p.share_info.length>8192)return;
  // KS-Downloader's APIExtractor uses share_info.photoId for the public ID.
  // The nested photoId can instead be a numeric, internal ID. Never replace
  // an unrelated public ID by the first item or by one found in a CDN URL.
  const share=new URLSearchParams(p.share_info);
  const exactly=(key,value)=>{
    const fields=[...share].filter(([k])=>k.toLowerCase()===key.toLowerCase());
    return fields.length===1&&fields[0][0]===key&&fields[0][1]===value;
  };
  if(!exactly('photoId',id)||!nonempty(p.userEid)||!exactly('userId',p.userEid)||
    !numeric(p.userId)||!(numeric(p.photoId)||p.photoId===id))stop('source_changed');
  const authors=roots.map(o=>o.userProfile).filter(a=>a?.profile&&
    (a.profile.eid===p.userEid||String(a.profile.user_id)===String(p.userId)));
  if(authors.length!==1||authors[0].profile.eid!==p.userEid||
     String(authors[0].profile.user_id)!==String(p.userId))stop('source_changed');
  const options=authors[0].userSettingOption;
  if(yes(options?.photo_download_deny))stop('save_forbidden');
  if(!no(options?.photo_download_deny)||!(yes(options?.download_deny)||no(options?.download_deny)))return;
  // Profile settings alone are not a positive grant. A fresh work-specific
  // confirmation is mandatory for this path, even after a previous scan.
  if(p.photoType!=='VIDEO')return atlasMedia(p.ext_params?.atlas??p.extParams?.atlas??p.atlas,p,id);
  const file=bestVideo(p,id);
  return file?[file]:undefined;
}

// KS-Downloader HTMLExtractor: atlas.list contains ordered relative paths.
// Only use the image CDN. Never substitute coverUrls or the separate music CDN.
function atlasMedia(atlas,photo,id){
  if(typeof atlas==='string'){
    try{atlas=JSON.parse(atlas)}catch{stop('save_permission_unknown')}
  }
  // An alternate shape groups multiple sizes/hosts under each picture.
  // A missing slot invalidates the gallery; never renumber later pictures.
  if(Array.isArray(atlas)){
    if(!atlas.length||atlas.length>200)stop('save_permission_unknown');
    const media=atlas.map((slot,i)=>bestPicture(slot,i+1,photo,id));
    if(media.some(m=>!m)||new Set(media.map(m=>m.url)).size!==media.length)stop('save_permission_unknown');
    return media;
  }
  restrictions(atlas);
  const {cdn,cdnList,list,size}=atlas??{};
  const hosts=[...(Array.isArray(cdn)?cdn:[]),...(Array.isArray(cdnList)?cdnList.map(row=>row?.cdn):[])];
  const host=hosts.find(h=>nonempty(h)&&/^[a-zA-Z0-9.-]+$/.test(h)&&trustedKuaishouMedia('https://'+h+'/'));
  if(!host||!Array.isArray(list)||!list.length||list.length>200||new Set(list).size!==list.length||
     !Array.isArray(size)||size.length!==list.length||size.some(s=>s==null)||
     [atlas.count,atlas.total].some(n=>n!=null&&String(n)!==String(list.length)))stop('save_permission_unknown');
  return list.map((path,i)=>{
    if(!nonempty(path)||!/^\/(?!\/)[a-zA-Z0-9_.~/-]+$/.test(path)||path.split('/').some(x=>x==='.'||x==='..')||
       /(?:^|\/)(?:poster|cover|avatar|qrcode)(?:[._/-]|$)/i.test(path))stop('save_permission_unknown');
    const url='https://'+host+path;
    const extension=/\.(jpe?g|png|webp|gif)$/i.exec(path)?.[1]?.toLowerCase();
    if(!extension||!trustedKuaishouMedia(url)||new URL(url).pathname!==path)stop('save_permission_unknown');
    return {index:i+1,kind:'image',extension,url,...dimensions(size[i])};
  });
}
