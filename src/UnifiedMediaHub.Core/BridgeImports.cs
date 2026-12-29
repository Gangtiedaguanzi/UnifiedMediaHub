using System.Globalization;using System.Text.Json;
namespace UnifiedMediaHub.Core;
public sealed class BridgeSourceInfo
{
 public string ListKind{get;set;}="";public string? ViewerId{get;set;}public string ViewerName{get;set;}="身份未提供";public int ItemCount{get;set;}public string? FolderTitle{get;set;}public bool ConfirmationRequired{get;set;}public bool Confirmed{get;set;}public string? ReviewAccountId{get;set;}
 // The Douyin page the batch came from (/user/<id>); later batches from the same page join this list.
 public string? PagePath{get;set;}
}
public static class BridgeImports
{
 // A long list is sent in batches of at most 1000. Batches from the same page within this window form one list.
 public static readonly TimeSpan ContinuationWindow=TimeSpan.FromHours(12);
 public static void RecordBatch(HubRepository repository,HubJob finished,BridgePayload payload,int total,bool joined)
 {
  // Updating the count changes updated_at, so the old reason no longer joins the job.
  // Carry only this import's terminal reason into the new status record.
  if(joined)repository.SetBridgeItemCount(finished.Id,total);
  if(finished.Status=="completed")
   repository.UpdateJob(finished.Id,"completed",UserText.BridgeImported(payload.Count,total,joined,BridgeUserScript.Outdated(payload.ScriptVersion)),reasonCode:finished.ReasonCode);
 }
 public static SourceRequest Source(BridgePayload payload,string? boundAccount)=>new(){Platform="douyin",Kind="bridge",Url="https://www.douyin.com/user/self",Label="来自 Edge 桥接",Bridge=new(){ListKind=payload.ListKind,FolderTitle=payload.FolderTitle,ViewerId=payload.ViewerId,ViewerName=payload.ViewerName,ItemCount=payload.Count,PagePath=payload.PagePath,ReviewAccountId=boundAccount,ConfirmationRequired=!string.IsNullOrEmpty(boundAccount)&&payload.ViewerId!=null&&payload.ViewerId!=boundAccount}};
 // True when the payload is the next batch of the open bridge list: same page, same list, same folder, same viewer, recent.
 public static bool Continues(HubJob? job,BridgePayload payload,DateTimeOffset now)=>
  job is {Source:{Platform:"douyin",Kind:"bridge",Bridge:{} info}}&&info.PagePath is {Length:>0} page&&payload.PagePath==page
  &&info.ListKind==payload.ListKind&&info.FolderTitle==payload.FolderTitle&&info.ViewerId==payload.ViewerId
  &&DateTimeOffset.TryParse(job.UpdatedAt,CultureInfo.InvariantCulture,DateTimeStyles.AssumeUniversal,out var updated)&&now-updated<ContinuationWindow&&now>=updated-TimeSpan.FromMinutes(5);
}
