import './fixtures/offline-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {withBrowserProfile, openBrowser} from '../src/shared/browser.mjs';
import {ordinaryLoginArgs} from '../src/shared/ordinary-login.mjs';
import {thumbnailCandidate} from '../src/shared/telegram-thumbnails.mjs';
const load=()=>import('../src/shared/installed-browser.mjs');
test('installed policy chooses system paths only, including Mac host simulation',async()=>{
 const {browserCandidates,selectBrowser}=await load();
 const win=browserCandidates('win32'),mac=browserCandidates('darwin');
 assert.equal(win[0].file,String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`);
 assert.equal(mac[0].file,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
 assert.equal(mac[1].file,'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
 assert.equal(selectBrowser('darwin',p=>p===mac[1].file).id,'edge');
 assert.equal(selectBrowser('win32',p=>p.endsWith('chrome.exe')).id,'chrome');
 assert.throws(()=>selectBrowser('darwin',()=>false),/browser_not_installed/);
 assert.throws(()=>selectBrowser('linux',()=>true),/unsupported_browser/);
});
test('rejects obsolete or untrusted targets before creating a profile',async t=>{
 const dataRoot=await mkdtemp(path.join(tmpdir(),'reject-'));t.after(()=>rm(dataRoot,{recursive:true,force:true}));
 for(const browserExecutable of [process.execPath,path.resolve('runtime/browsers/chromium-1248/chrome-win64/chrome.exe'),path.join(dataRoot,'msedge.exe')]){
  await assert.rejects(withBrowserProfile({dataRoot,browserExecutable},'x',null,()=>assert.fail('invalid target accepted')),/invalid_browser_path/);
 }
 assert.deepEqual(await readdir(dataRoot),[]);
});
test('ordinary browser retains system sandbox and uses separate profile',()=>{
 const args=ordinaryLoginArgs('example-profile','about:blank');
 assert.equal(args[0],'--user-data-dir=example-profile');
 assert.equal(args.some(s=>s.includes('Sandbox')||s.includes('no-sandbox')),false);
});
test('system browser in offline dedicated profile loads synthetic html only',async t=>{
 const {selectBrowser}=await load();const selected=selectBrowser();
 const dataRoot=await mkdtemp(path.join(tmpdir(),'dedicated-'));t.after(()=>rm(dataRoot,{recursive:true,force:true}));
 const paths={dataRoot,browserExecutable:selected.file};
 await withBrowserProfile(paths,'douyin',null,async lease=>{
  assert.equal(lease.executable,selected.file);
  assert.equal(lease.profile,path.join(dataRoot,'private','browser',selected.id,'douyin'));
  const context=await openBrowser(paths,'douyin',{headless:true,profileLease:lease});
  try{
   const page=await context.newPage();await page.setContent('<title>local-only</title>');
   assert.equal(await page.title(),'local-only');assert.equal(page.url(),'about:blank');
   await assert.rejects(withBrowserProfile(paths,'x',null,()=>{}),/profile_busy/);
   await assert.rejects(openBrowser({...paths,browserExecutable:process.execPath},'douyin',{headless:true,profileLease:lease}),/invalid_profile_lease/);
  }finally{await context.close();}
 });
});
test('reject extra JPEG markers and ignore missing Telegram sizes',()=>{
 const candidate=Sizes=>thumbnailCandidate({Media:{Photo:{Sizes}}});
 assert.equal(candidate([{Type:'i',Bytes:Buffer.from([1,12,10,1,255,217,2]).toString('base64')}]),null);
 assert.equal(candidate([null,{},undefined]),null);
});
