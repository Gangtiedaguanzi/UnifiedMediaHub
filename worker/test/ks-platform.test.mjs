import test from 'node:test';
import assert from 'node:assert/strict';
import {adapters} from '../src/adapters/index.mjs';
import {validateRequest} from '../src/shared/protocol.mjs';
import {contentKey,relativeMediaPath} from '../src/shared/paths.mjs';

const paths={dataRoot:process.cwd(),downloadRoot:process.cwd(),browserExecutable:process.cwd(),engineRoot:process.cwd()};
const platform='kuaishou',url='https://www.kuaishou.com/short-video/abc_12';
const item={platform,contentId:'abc_12',key:'kuaishou:abc_12',sourceUrl:url,selected:true,media:[{index:1,kind:'image',extension:'jpg'}]};
const request={version:1,requestId:'offlineKS',operation:'download',source:{platform,url,kind:'single'},paths,items:[item]};
test('Kuaishou accepts single shared work and can resume only that work',()=>{
  assert.equal(validateRequest(request),request);
  assert.equal(contentKey(item),item.key);
  assert.match(relativeMediaPath(item,item.media[0]),/^kuaishou[\\/]/);
  assert.deepEqual(Object.keys(adapters.kuaishou).filter(k=>['scan','download','login','listFolders'].includes(k)).sort(),['download','scan']);
  validateRequest({...request,operation:'scan',items:null,source:{...request.source,url:'https://v.kuaishou.com/fixture/'}});
});
test('Kuaishou rejects unsupported listings, forged and ambiguous selections',()=>{
  for(const kind of ['liked','saved','saved_folder','profile','chat']) assert.throws(()=>validateRequest({...request,source:{...request.source,kind}}));
  for(const operation of ['login','listFolders','listChats'])assert.throws(()=>validateRequest({...request,operation}));
  for(const bad of ['https://www.kuaishou.com/short-video/other',url+'#fragment',url.replace('https','http'),url.replace('/abc','/../short-video/abc')])
    assert.throws(()=>validateRequest({...request,source:{...request.source,url:bad}}));
  for(const items of [[],[item,item],[{...item,platform:'douyin'}],[{...item,key:'kuaishou:abc'}],[{...item,sourceUrl:url+'2'}]])assert.throws(()=>validateRequest({...request,items}));
  assert.throws(()=>contentKey({...item,contentId:'a'.repeat(65)}));
});
