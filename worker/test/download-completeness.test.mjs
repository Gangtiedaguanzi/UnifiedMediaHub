import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {downloadAsset} from '../src/shared/download.mjs';

const video=Buffer.alloc(1024);
video.write('ftyp',4);
for(const [status,range,length,accept] of [
  [206,'bytes 0-1023/4096','1024',false],
  [206,'bytes 1-1024/1025','1024',false],
  [206,'bytes 0-1023/*','1024',false],
  [206,undefined,'1024',false],
  [206,'bytes 0-1023/1024, bytes 0-1023/1024','1024',false],
  [206,'bytes 0-1024/1025',undefined,false],
  [206,'bytes 0-1023/1024','1023',false],
  [200,'bytes 0-1023/4096','1024',false],
  [200,undefined,'1.024e3',false],
  [202,undefined,'1024',false],
  [206,'bytes 0-1023/1024','1024',true],
  [206,'bytes 0-1023/1024',undefined,true],
  [200,undefined,'1024',true],
  [200,undefined,undefined,true]
]){
  test('whole-file verification '+[status,range,length].join(' / '),async t=>{
    const root=await mkdtemp(path.join(os.tmpdir(),'umh-whole-'));
    t.after(()=>rm(root,{recursive:true,force:true}));
    const headers={'content-type':'video/mp4'};
    if(range!=null)headers['content-range']=range;
    if(length!=null)headers['content-length']=length;
    const transfer=downloadAsset({root,item:{platform:'douyin',contentId:'1234567'},
      asset:{index:1,kind:'video',extension:'mp4',url:'https://fixture.invalid/video'},
      fetchImpl:async()=>new Response(video,{status,headers})});
    if(accept){
      const receipt=await transfer;
      assert.equal(receipt.status,'completed');
      assert.equal(receipt.bytes,video.length);
      assert.deepEqual(await readFile(receipt.filePath),video);
    }else await assert.rejects(transfer,/size_mismatch/);
    const names=await readdir(root,{recursive:true});
    assert.equal(names.filter(p=>p.endsWith('.mp4')).length,accept?1:0);
    assert.equal(names.some(p=>p.endsWith('.part')),false);
  });
}

for(const [ext,bytes] of [
 ['webp',Buffer.from('RIFF1234WEBPVP8 synthetic')],
 ['png',Buffer.from('89504e470d0a1a0a0011','hex')],
 ['gif',Buffer.from('GIF89a synthetic')],
 ['jpg',Buffer.from('ffd8ff01','hex')]
])test('XHS image uses the actual '+ext+' signature for saving, conflict checks and reuse',async t=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'umh-image-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const item={platform:'xiaohongshu',contentId:'synthetic'},asset={index:1,kind:'image',extension:'jpg',url:'https://fixture.invalid/image.jpg'};
 const save=(folder,data=bytes,details=asset)=>downloadAsset({root,item,folder,asset:details,
   fetchImpl:async()=>new Response(data,{headers:{'content-type':'image/jpeg'}})});
 const first=await save('One');
 assert.equal(path.extname(first.filePath),'.'+ext);
 assert.deepEqual(await readFile(first.filePath),bytes);
 const duplicate=await save('One');
 assert.equal(duplicate.status,'skipped');assert.equal(duplicate.filePath,first.filePath);
 await assert.rejects(save('One',Buffer.concat([bytes,Buffer.from('changed')])),/file_conflict/);
 const next=await save('Two',null,{...asset,reuseFrom:first.filePath,reuseBytes:first.bytes,reuseSha256:first.sha256});
 assert.equal(path.extname(next.filePath),'.'+ext);
 assert.equal(next.sha256,first.sha256);
 const names=await readdir(root,{recursive:true});
 assert.equal(names.filter(p=>p.endsWith('.part')).length,0);
});
