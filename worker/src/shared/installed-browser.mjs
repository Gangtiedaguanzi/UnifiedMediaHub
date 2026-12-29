import {existsSync} from 'node:fs';
import {lstat,realpath,access} from 'node:fs/promises';
import {constants} from 'node:fs';
import {rejectLinks} from './paths.mjs';

// Only machine-level installs at fixed, conventional paths. No PATH, profile,
// manifest file, registry entry or environment override can supply an executable.
export function browserCandidates(os=process.platform){
  if(os==='darwin')return [
    {id:'chrome',file:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'},
    {id:'edge',file:'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'}
  ];
  if(os!=='win32')throw new Error('unsupported_browser');
  const x64='C:\\Program Files', x86='C:\\Program Files (x86)';
  return [
    ...[x86,x64].map(dir=>({id:'edge',file:dir+'\\Microsoft\\Edge\\Application\\msedge.exe'})),
    ...[x64,x86].map(dir=>({id:'chrome',file:dir+'\\Google\\Chrome\\Application\\chrome.exe'}))
  ];
}

export function selectBrowser(os=process.platform,exists=existsSync){
  const selected=browserCandidates(os).find(c=>exists(c.file));
  if(!selected)throw new Error('browser_not_installed');
  return selected;
}

export async function verifiedBrowser(requested){
  const selected=browserCandidates().find(c=>c.file===requested);
  if(!selected)throw new Error('invalid_browser_path');
  await rejectLinks(selected.file);
  try{
    const f=await lstat(selected.file);
    const canonical=await realpath(selected.file);
    const same=process.platform==='win32'
      ? canonical.toLowerCase()===selected.file.toLowerCase()
      : canonical===selected.file;
    if(!f.isFile()||!same)throw new Error('invalid_browser_path');
    await access(selected.file,constants.X_OK);
  } catch(err){
    if(err.code==='ENOENT')throw new Error('browser_not_installed');
    throw err;
  }
  return selected;
}
