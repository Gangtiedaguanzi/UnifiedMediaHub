import { openBrowser } from '../shared/browser.mjs';
import {randomUUID} from 'node:crypto';
import { downloadAsset } from '../shared/download.mjs';
import { applyMediaSelection } from '../shared/selection.mjs';
import { ActionRequired } from '../shared/source-resolution.mjs';
import { diskFull } from '../shared/storage-budget.mjs';
import { bounded } from '../shared/source-observation.mjs';
import { observeKuaishou } from '../shared/kuaishou-page.mjs';
import { kuaishouRoute, trustedKuaishouMedia } from '../shared/kuaishou-url.mjs';

const stop = code => { throw new ActionRequired(code,code); };
const completed = { status:'completed', completeness:'unknown' };

// Persist the work identity and file positions, never the transient download links
// or the host's local reuse proofs. A scan result is not authorization to transfer.
function publicItem({countVerified,requiresSaveConfirmation,...item}) {
  return {...item,media:item.media.map(({index,kind,extension,width,height,expectedBytes})=>({
    index,kind,extension,url:null,...(width&&height?{width,height}:{}),...(expectedBytes?{expectedBytes}:{})
  }))};
}

export function kuaishouAdapter({open=openBrowser,transfer=downloadAsset,wait,navigationMs}={}) {
  async function run(ctx, downloading) {
    const {source,items=[]}=ctx.request;
    const paths=ctx.paths??ctx.request.paths;
    let browser;
    try {
      ctx.signal?.throwIfAborted();
      if (source.platform!=='kuaishou' || source.kind!=='single') stop('unsupported_source');
      const route=kuaishouRoute(source.url);
      if (!route) stop('invalid_source');
      const selected=downloading ? items.filter(item=>item.selected!==false) : [];
      if (downloading && !selected.length) return completed;
      const [original]=selected;
      if (downloading && (selected.length!==1 || original.platform!=='kuaishou' ||
          kuaishouRoute(original.sourceUrl)?.id!==original.contentId ||
          (route.id && route.id!==original.contentId) ||
          (original.key && original.key!=='kuaishou:'+original.contentId))) stop('source_changed');
      if (original?.mediaResolved && !original.media.length) stop('save_permission_unknown');

      browser=await open(paths,'kuaishou',{signal:ctx.signal,mobileShare:!!route.short});
      const page=await browser.newPage();
      const confirmDirect=ctx.allowKuaishouReview&&ctx.controls?.waitFor?async()=>{
        try{
          await bounded(async signal=>{
            const reply=ctx.controls.waitFor('continue',signal);
            await Promise.all([reply,ctx.emit('needs_action',{code:'ks_confirm_direct',awaitingInput:true})]);
          },ctx.signal,90000,'ks_confirm_expired');
        }catch(error){
          ctx.signal?.throwIfAborted();
          stop(error.message==='ks_confirm_expired'?'ks_confirm_expired':'operation_failed');
        }
      }:null;
      const read=await observeKuaishou(page,source,original?.contentId??route.id,ctx.signal,wait,
        {diagnostics:ctx.diagnostics,navigationMs,confirmDirect});
      const fresh=await read();
      if (!downloading) {
        await ctx.emit('item',{item:publicItem(fresh)});
        return {status:'completed',completeness:fresh.countVerified?'complete':'partial'};
      }
      // The host retains the complete scan layout through local file checks.
      // A resume mask alone cannot distinguish a skipped file from a new one.
      if(ctx.kuaishouLayout && ctx.kuaishouLayout!==fresh.media.map(m=>m.kind==='image'?'i':'v').join(''))
        stop('media_selection_changed');
      const pending=applyMediaSelection(original,fresh);
      if(fresh.requiresSaveConfirmation){
        if(!ctx.allowKuaishouReview||!ctx.controls?.waitFor)stop('save_permission_unknown');
        const inputId=randomUUID();
        try{
          await bounded(async signal=>{
            const reply=ctx.controls.waitFor('continue',signal,c=>c.inputId===inputId);
            await Promise.all([reply,ctx.emit('needs_action',{code:'save_permission_unknown',awaitingInput:true,inputId})]);
          },ctx.signal,90000,'ks_confirm_expired');
        }catch(error){
          ctx.signal?.throwIfAborted();
          stop(error.message==='ks_confirm_expired'?'ks_confirm_expired':'operation_failed');
        }
      }
      await ctx.emit('item',{item:publicItem(pending)});
      let failed=false;
      for (const {index} of pending.media) {
        // Recheck the page, including explicit denials, immediately before each save.
        const item=applyMediaSelection(pending,await read());
        const asset=item.media.find(a=>a.index===index);
        if(!!item.requiresSaveConfirmation!==!!fresh.requiresSaveConfirmation||
           (item.requiresSaveConfirmation&&asset.url!==fresh.media[index-1]?.url))stop('source_changed');
        let receipt;
        try {
          receipt=await transfer({root:paths.downloadRoot,category:paths.category,folder:paths.folder,
            dataRoot:paths.dataRoot,item,asset,allowedUrl:trustedKuaishouMedia,signal:ctx.signal,
            onProgress:bytes=>ctx.emit('progress',{phase:'download',bytes})});
        } catch(error) {
          ctx.signal?.throwIfAborted();
          if (diskFull(error)) stop('disk_full');
          if (error.message==='storage_budget') stop('storage_budget');
          if (error.message==='unexpected_html') stop('unexpected_html');
          if (error.httpStatus===401) stop('auth_required');
          if (error.httpStatus===429) stop('rate_limited');
          if (error.httpStatus===403 || ['invalid_media_host','invalid_redirect','not_media'].includes(error.message))
            stop('save_permission_unknown');
          if ([404,410].includes(error.httpStatus)) stop('work_unavailable');
          failed=true;
          receipt={contentKey:item.key,mediaIndex:index,filePath:'',bytes:0,sha256:'',status:'failed',
            errorCode:error.message==='file_conflict'?'file_conflict':'transfer_failed'};
        }
        ctx.signal?.throwIfAborted();
        await ctx.emit('receipt',{receipt});
      }
      return failed ? {status:'failed',completeness:'unknown'} : completed;
    } catch(error) {
      ctx.signal?.throwIfAborted();
      if (!(error instanceof ActionRequired)) throw error;
      await ctx.emit('needs_action',{code:error.code,reasonCode:error.code});
      return {status:'needs_action',completeness:'partial',reasonCode:error.code};
    } finally {
      await browser?.close();
    }
  }
  return {scan:ctx=>run(ctx,false),download:ctx=>run(ctx,true)};
}

export const {scan,download}=kuaishouAdapter();
