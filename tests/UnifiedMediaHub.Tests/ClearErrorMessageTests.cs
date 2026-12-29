using UnifiedMediaHub.Core;using Xunit;
namespace UnifiedMediaHub.Tests;
// Real failures (a removed drive, a Telegram flood wait) were shown only as generic text.
public sealed class ClearErrorMessageTests
{
 static ContentItem Photo(int i)=>new(){Key="telegram:channel_7:"+i,Platform="telegram",ContentId=i.ToString(),ChatId="channel_7",MessageId=i.ToString(),SourceUrl="https://t.me/c/7/"+i,Selected=true,MediaResolved=true,Media=[new(){Index=1,Kind="image",Extension="jpg"}]};
 static SourceRequest Chat()=>new(){Platform="telegram",Kind="chat",Url="https://t.me/c/7",ChatId="channel_7",AccountId="123"};
 [Fact]public async Task DownloadToAMissingDriveStopsBeforeTheWorkerAndNamesTheLocation()
 {
  var letter=Enumerable.Range('D','Z'-'D'+1).Select(c=>(char)c).Reverse().First(c=>!Directory.Exists(c+@":\"));
  var missing=letter+@":\统一媒体下载";
  var root=Path.Combine(Path.GetTempPath(),"umh-root-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
  try{using var repo=new HubRepository(Path.Combine(root,"hub.db"));repo.Initialize();var job=repo.CreateJob(Chat(),missing);repo.UpsertItems(job.Id,[Photo(1)]);
   var calls=0;var runner=new FixtureRunner((_,_,_)=>{calls++;return Task.CompletedTask;});
   await using var hub=new HubCoordinator(repo,runner,new(){DataRoot=root,DownloadRoot=root});hub.Enable();await hub.Submit(job.Id,"download");
   var done=repo.GetJob(job.Id)!;Assert.Equal(0,calls);Assert.Equal("needs_action",done.Status);Assert.Equal("download_root_unavailable",done.ReasonCode);Assert.Contains(missing,done.Message);}
  finally{Directory.Delete(root,true);}
 }
 // A size/time boundary used to read "需要人工输入或选择页面标签", which the user could not act on.
 [Fact]public async Task AnEngineBoundarySaysTheBatchStoppedAndHowToContinue()
 {
  var root=Path.Combine(Path.GetTempPath(),"umh-limit-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
  try{using var repo=new HubRepository(Path.Combine(root,"hub.db"));repo.Initialize();var job=repo.CreateJob(Chat(),root);repo.UpsertItems(job.Id,[Photo(1)]);
   var runner=new FixtureRunner(async(request,emit,_)=>{await emit(new(){Type="account",Platform="telegram",Authenticated=true,AccountId="123"});await emit(new(){Type="needs_action",Code="engine_limit"});await emit(new(){Type="complete",Status="needs_action",Completeness="partial",ReasonCode="engine_limit"});});
   await using var hub=new HubCoordinator(repo,runner,new(){DataRoot=root,DownloadRoot=root});hub.Enable();await hub.Submit(job.Id,"download");
   var done=repo.GetJob(job.Id)!;Assert.Equal("needs_action",done.Status);Assert.Equal("engine_limit",done.ReasonCode);Assert.Contains("再点一次",done.Message);Assert.DoesNotContain("页面标签",done.Message);}
  finally{Directory.Delete(root,true);}
 }
 // The bottom line said "verifying finished files" for a whole 134-video download.
 [Fact]public async Task DownloadMessageCountsFinishedItems()
 {
  var root=Path.Combine(Path.GetTempPath(),"umh-progress-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
  try{using var repo=new HubRepository(Path.Combine(root,"hub.db"));repo.Initialize();var job=repo.CreateJob(new(){Platform="x",Kind="profile",Url="https://x.com/alice"},root);
   static ContentItem Post(int i)=>new(){Key="x:"+i,Platform="x",ContentId=i.ToString(),Author="alice",SourceUrl="https://x.com/alice/status/"+i,Selected=true,MediaResolved=true,Media=[new(){Index=1,Kind="image",Extension="jpg"}]};
   repo.UpsertItems(job.Id,[Post(1),Post(2),Post(3)]);var seen=new List<string?>();
   var runner=new FixtureRunner(async(request,emit,_)=>{
    seen.Add(repo.GetJob(job.Id)!.Message);
    var file=Path.Combine(root,"x","1.jpg");Directory.CreateDirectory(Path.GetDirectoryName(file)!);await File.WriteAllBytesAsync(file,[1,2,3]);
    await emit(new(){Type="receipt",Receipt=new(){ContentKey="x:1",MediaIndex=1,FilePath=file,Bytes=3,Sha256=Convert.ToHexString(System.Security.Cryptography.SHA256.HashData([1,2,3])),Status="completed"}});
    seen.Add(repo.GetJob(job.Id)!.Message);
    await emit(new(){Type="complete",Status="completed",Completeness="partial"});});
   await using var hub=new HubCoordinator(repo,runner,new(){DataRoot=root,DownloadRoot=root});hub.Enable();await hub.Submit(job.Id,"download");
   Assert.Equal(["正在下载：已完成 0 / 3 条","正在下载：已完成 1 / 3 条"],seen.Select(m=>m![..m!.IndexOf('。')]));}
  finally{Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();Directory.Delete(root,true);}
 }
 [Theory][InlineData(150,"3 分钟")][InlineData(45,"1 分钟")][InlineData(7200,"2 小时")]
 public async Task TelegramFloodWaitTellsHowLongToWait(int seconds,string expected)
 {
  var root=Path.Combine(Path.GetTempPath(),"umh-flood-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
  try{using var repo=new HubRepository(Path.Combine(root,"hub.db"));repo.Initialize();var job=repo.CreateJob(Chat(),root);repo.UpsertItems(job.Id,[Photo(1)]);
   var runner=new FixtureRunner(async(request,emit,_)=>{await emit(new(){Type="account",Platform="telegram",Authenticated=true,AccountId="123"});await emit(new(){Type="needs_action",Code="rate_limited",RetryAfterSeconds=seconds});await emit(new(){Type="complete",Status="needs_action",Completeness="partial",ReasonCode="rate_limited"});});
   await using var hub=new HubCoordinator(repo,runner,new(){DataRoot=root,DownloadRoot=root});hub.Enable();await hub.Submit(job.Id,"download");
   var done=repo.GetJob(job.Id)!;Assert.Equal("rate_limited",done.ReasonCode);Assert.Contains(expected,done.Message);Assert.Contains("后再试",done.Message);}
  finally{Directory.Delete(root,true);}
 }
}
