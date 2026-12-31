import test from 'node:test';
import assert from 'node:assert/strict';
import {shareMedia} from '../src/shared/kuaishou-share.mjs';
import {applyMediaSelection} from '../src/shared/selection.mjs';

const id='SyntheticKs1234',host='https://media.kwimgs.com/',url=name=>host+name+'.mp4';
const main={url:url('default')};
const video=(name,width,height,options={})=>({url:url(name),width,height,...options});
const manifest=(...sets)=>({adaptationSet:sets.map(representation=>({representation}))});
const portrait=video('portrait',1080,1920,{frameRate:30,avgBitrate:2400,fileSize:3000000,videoCodec:'hevc'});
const hd=video('hd',720,1280,{frameRate:60,avgBitrate:5000,videoCodec:'avc'});
function read(fields){
  const photo={photoId:'9007199254740993',share_info:'userId=Synthetic&photoId='+id,userEid:'Synthetic',userId:12,
    photoStatus:0,photoType:'VIDEO',width:3840,height:2160,mainMvUrls:[main],...fields};
  const userProfile={profile:{user_id:12,eid:'Synthetic'},userSettingOption:{photo_download_deny:'0',download_deny:'0'}};
  const json=JSON.stringify({post:{result:1,photo},account:{userProfile}});
  return shareMedia('<script>window.INIT_STATE = '+json+';</script>',id);
}
function best(...sets){return read({manifest:manifest(...sets)})?.[0];}

test('compare all Kuaishou tracks by real dimensions in either orientation, not the top-level size or URL order',()=>{
  for(const sets of [[[hd],[portrait]],[[portrait,hd]],[[hd,portrait]]]){
    const asset=best(...sets);
    assert.equal(asset.url,portrait.url);
    assert.equal(asset.expectedBytes,3000000);
    assert.deepEqual([asset.width,asset.height,asset.fps],[1080,1920,30]);
  }
  const horizontal=video('landscape',1920,1080);
  assert.equal(best([hd,horizontal]).url,horizontal.url);
  assert.equal(best([portrait],[video('4k',3840,2160)]).url,url('4k'));
  assert.equal(best([{...hd,qualityType:'2160p',quality:9000},portrait]).url,portrait.url);
});
test('equal resolution prefers frame rate, then bitrate, then bytes, regardless of encode order',()=>{
  const v30=video('compact',720,1280,{frameRate:30,avgBitrate:1174,fileSize:1527374,videoCodec:'hevc'});
  const v60=video('large',720,1280,{frameRate:60,avgBitrate:2578,fileSize:3335395,videoCodec:'avc'});
  assert.equal(best([v30,v60]).url,v60.url);
  assert.equal(best([v60,{...v30,avgBitrate:4000}]).url,v60.url);
  assert.equal(best([v60,{...v30,frameRate:60,avgBitrate:4000}]).url,v30.url);
  assert.equal(best([{...v30,avgBitrate:2578,frameRate:60},v60]).url,v60.url);
  assert.equal(best([{...v30,frameRate:60,avgBitrate:2578,fileSize:3335395},v60]).url,v60.url);
});
test('separate HEVC lists, annotated main files and legitimate backup MP4s participate in the same ranking',()=>{
  for(const fields of [
    {manifest:manifest([hd]),manifestH265:{json:manifest([portrait])}},
    {videoResource:{json:{h264:manifest([hd]),hevc:manifest([portrait])}}},
    {mainMvUrls:[hd,portrait]},
    {manifest:manifest([hd,{...portrait,url:null,backupUrl:[portrait.url]}])},
    {manifest:manifest([hd,{...portrait,width:undefined,height:undefined,qualityType:'1080p'}])}
  ])assert.equal(read(fields)[0].url,portrait.url);
  assert.equal(read({mainMvUrls:[main]})[0].url,main.url);
  assert.equal(read({mainMvUrls:[{url:'https://untrusted.invalid/download.mp4'},main]})[0].url,main.url);
});
test('do not admit hidden, preview, restricted, foreign-work, unsupported, or audio-only resources',()=>{
  for(const flag of [{hidden:true},{hidden:'1'},{isPreview:true},{isPaid:1},{isDrm:true},{encrypted:true},{needLogin:true},
    {allowDownload:false},{canDownload:0},{disabled:true},{isVip:true},{photoId:'Different'},{contentType:'audio'},
    {mimeType:'audio/mp4'},{videoCodec:'aac'},{url:host+'playlist.m3u8'},{url:host+'preview.mp4'},
    {url:'https://elsewhere.invalid/wrong.mp4'}]){
    assert.equal(best([hd,{...portrait,...flag}]).url,hd.url,JSON.stringify(flag));
  }
  for(const flag of [{contentType:'audio'},{hidden:true},{isPaid:true}]){
    const m=manifest([hd],[portrait]);Object.assign(m.adaptationSet[1],flag);
    assert.equal(read({manifest:m})[0].url,hd.url);
  }
  assert.equal(read({mainMvUrls:[{url:portrait.url}],manifest:manifest([{...portrait,hidden:true}])}),undefined);
});
test('no manifest can authorize an unrelated or forbidden post',()=>{
  for(const fields of [{share_info:'photoId=Other&userId=Synthetic'},{canDownload:false},{downloadInfo:{forbidDownload:true}}])
    assert.throws(()=>read({...fields,manifest:manifest([portrait])}),e=>['source_changed','save_forbidden'].includes(e.code));
});
const gallery=atlas=>read({photoType:'VERTICAL_ATLAS',ext_params:{atlas}});
test('retain the published album paths when only the structured CDN list is available',()=>{
  const [one]=gallery({cdnList:[{cdn:'untrusted.invalid'},{cdn:'valid.yximgs.com'}],
    list:['/ufile/atlas/p.webp'],size:[{w:1800,h:2400}]});
  assert.equal(one.url,'https://valid.yximgs.com/ufile/atlas/p.webp');
  assert.equal(one.extension,'webp');
});
test('a larger refreshed gallery slot cannot use a smaller cached copy without a length hint',()=>{
  const item={platform:'kuaishou',contentId:id,mediaResolved:true};
  const old={index:1,kind:'image',width:720,height:960,reuseFrom:'old',reuseBytes:333,reuseSha256:'f'.repeat(64)};
  const updated={index:1,kind:'image',width:1080,height:1440,url:host+'fresh.webp'};
  const select=next=>applyMediaSelection({...item,media:[old]},{...item,media:[next]}).media[0];
  assert.equal(select(updated).reuseFrom,undefined);
  assert.equal(select({...updated,width:720,height:960}).reuseFrom,'old');
});
test('a preview or protected picture cannot outrank a permitted file in a gallery slot',()=>{
  const valid={url:host+'allowed.webp',width:720,height:960};
  for(const marker of [{isThumbnail:true},{isEncrypted:true},{type:'cover'},{needPay:true},{role:'preview'},{hidden:true},{photoId:'Other'}]){
    const [one]=gallery([{cdnUrls:[valid,{...marker,url:host+'x.webp',width:1920,height:2560}]}]);
    assert.equal(one.url,valid.url,JSON.stringify(marker));
  }
});
test('keep original atlas bytes and order, and the per-file sizes rather than the post size',()=>{
  const [one,two]=gallery({cdn:['cdn.yximgs.com'],list:['/safe/a.webp','/safe/b.jpg'],size:[{w:1080,h:1446},{w:1080,h:1440}]});
  assert.deepEqual([one.width,one.height,two.width,two.height],[1080,1446,1080,1440]);
  assert.equal(one.url,'https://cdn.yximgs.com/safe/a.webp');
  assert.equal(two.url,'https://cdn.yximgs.com/safe/b.jpg');
});
test('choose the best allowed picture per slot, never turn multiple mirrors into extra images',()=>{
  const small={url:host+'small.webp',width:500,height:700};
  const big={url:host+'full.webp?sig=PRIVATE',width:1800,height:2400};
  const hidden={url:host+'hidden.jpg',width:4096,height:4096,hidden:true};
  const two={url:host+'second.jpg',width:640,height:960};
  const slots=[{cdnUrls:[small,hidden,big]},{cdnUrls:[two,{...two,url:host+'mirror.jpg'}]}];
  for(const value of [slots,JSON.stringify(slots)]){
    const media=gallery(value);
    assert.deepEqual(media.map(m=>[m.index,m.url]),[[1,big.url],[2,two.url]]);
  }
  assert.throws(()=>gallery([{cdnUrls:[big]},{cdnUrls:[hidden]}]),e=>e.code==='save_permission_unknown');
  assert.throws(()=>gallery([{cdnUrls:[big]},{cdnUrls:[big]}]),e=>e.code==='save_permission_unknown');
});
