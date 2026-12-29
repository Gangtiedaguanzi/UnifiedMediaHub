import path from 'node:path';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';

const maxChats=5000; // engines/tdl/overlay/app/chat/machine_list.go, MachineMaxLimit
const readJSON=async name=>JSON.parse(await readFile(new URL(name,import.meta.url),'utf8'));
async function sha256(file){
 const hash=createHash('sha256');
 for await(const chunk of createReadStream(file))hash.update(chunk);
 return hash.digest('hex');
}

// All invocations flow through the injected runner. Importing this module launches nothing.
export async function verifyPackageEngines({release,smokeRoot,run,digest=sha256}){
 const pins=await readJSON('./runtime-manifest.json');
 const upstream=await readJSON('../engines/tdl/upstream.json');
 if(pins.tdl.version!=='v0.20.4+umh.6'||pins.tdl.version!==upstream.forkVersion||pins.galleryDl.version!=='1.32.20')
  throw new Error('Unreviewed engine version: recheck the pre-initialization limits first');
 const tdl=path.join(release,'runtime/engines/tdl/tdl.exe');
 const gallery=path.join(release,'runtime/engines/gallery-dl/gallery-dl.exe');
 if(await digest(tdl)!==pins.tdl.exe.sha256||await digest(gallery)!==pins.galleryDl.exe.sha256)
  throw new Error('Package engine hash mismatch');
 const checks=[];
 function invoke(name,exe,args,onLine){
  const root=path.join(smokeRoot,name);
  return run({executable:exe,args:exe===tdl?['--storage','type=bolt,path='+path.join(root,'storage'),'-n','umh-offline-smoke',...args]:args,
   root,timeoutMs:15000,maxOutput:1024*1024,onLine});
 }
 for(const [name,exe,args,accept] of [
  ['gallery-version',gallery,['--version'],s=>s.trim()===pins.galleryDl.version],
  ['tdl-version',tdl,['version'],s=>{
   const versions=s.split('\n').map(line=>line.trim()).filter(line=>line.startsWith('Version:'));
   return versions.length===1&&versions[0]==='Version: '+pins.tdl.version;
  }],
  ['machine-login',tdl,['umh','login','--help'],s=>/\bumh login\s/.test(s)],
  ['machine-login-qr',tdl,['umh','login-qr','--help'],s=>/\bumh login-qr\s/.test(s)],
  ['current-identity',tdl,['umh','identity','--help'],s=>/\bumh identity\s/.test(s)],
  ['bounded-chats',tdl,['umh','chats','--help'],s=>s.includes('--limit')&&s.includes('(1..'+maxChats+')')],
  ['typed-selected',tdl,['download','--help'],s=>s.includes('--strict-peer')],
  ['typed-export',tdl,['chat','export','--help'],s=>s.includes('--peer-type')&&s.includes('--strict-peer')],
 ]){
  const result=await invoke(name,exe,args);
  if(!accept(result.stdout+'\n'+result.stderr))throw new Error('Engine check failed: '+name);
  checks.push({name,passed:true});
 }
 // Never issue a valid chats request. This fork rejects these inputs at flag/Args
 // validation, before the root pre-run and Telegram client setup (cmd/umh_test.go).
 for(const [name,tail,code] of [
  ['chats-limit-zero',['--limit','0'],'invalid_input'],
  ['chats-limit-high',['--limit',String(maxChats+1)],'invalid_input'],
  ['chats-limit-negative',['--limit','-1'],'invalid_input'],
  ['chats-limit-invalid',['--limit','synthetic-secret'],'operation_failed'],
  ['chats-unknown-flag',['--invalid=synthetic-secret'],'operation_failed'],
 ]){
  let count=0,valid=false,failedAsExpected=false;
  try{
   await invoke(name,tdl,['umh','chats',...tail],line=>{
    count++;
    const event=JSON.parse(line);
    valid=event?.version===1&&event.type==='error'&&event.code===code&&Object.keys(event).length===3;
   });
  }catch(error){failedAsExpected=error?.engineCode===code&&error.message===code;}
  // isolatedProcess maps many exit failures to operation_failed. Require its
  // matching machine event too, without echoing any raw engine output.
  if(!failedAsExpected||count!==1||!valid)throw new Error('Invalid-input check failed: '+name);
  checks.push({name,passed:true});
 }
 return checks;
}

if(import.meta.main){
 // The Playwright test preload does not block native executable traffic.
 // Use only in an externally network-isolated, owned job with a trusted package.
 const [releaseArg,outputArg,confirmation,...extra]=process.argv.slice(2);
 if(!releaseArg||!outputArg||confirmation!=='--offline-isolated'||extra.length)
  throw new Error('Requires <release> <output> --offline-isolated in a network-isolated job');
 const release=path.resolve(releaseArg),output=path.resolve(outputArg);
 const {isolatedProcess}=await import('../worker/src/shared/engines.mjs');
 await mkdir(output,{recursive:true});
 const smokeRoot=await mkdtemp(path.join(output,'engine-smoke-'));
 const checks=await verifyPackageEngines({release,smokeRoot,run:isolatedProcess});
 await writeFile(path.join(output,'engine-smoke.json'),JSON.stringify({evidence:'Pinned package binary versions, help and invalid arguments only',checks},null,2));
 console.log(JSON.stringify(checks));
}
