using System.Net;using System.Net.Sockets;using System.Text;using System.Text.RegularExpressions;using UnifiedMediaHub.Core;using Xunit;
namespace UnifiedMediaHub.Tests;
// A long Douyin list (over 1000 works) arrives in several bridge batches; the userscript is served by the app itself.
public sealed class BridgeContinuationTests
{
 static string Body(string path="/user/author-a",string kind="profile",string? version="\"0.2.0\"",string? folder=null,string hrefId="1234567890123456789")=>
  "{\"bridgeVersion\":\"1\",\"platform\":\"douyin\",\"listKind\":\""+kind+"\",\"page\":{\"path\":\""+path+"\",\"tab\":\""+(kind=="profile"?"post":kind=="saved_folder"?"favorite_folder":"like")+"\"}"
  +(folder==null?"":",\"folder\":{\"title\":\""+folder+"\"}")+(version==null?"":",\"scriptVersion\":"+version)
  +",\"items\":[{\"hrefId\":\""+hrefId+"\",\"aweme\":{\"awemeId\":\""+hrefId+"\"}}]}";
 static BridgePayload Parse(string body)=>BridgePayload.Parse(Encoding.UTF8.GetBytes(body));
 static HubJob Job(BridgePayload payload,DateTimeOffset updated)=>new(){Id="open",Source=BridgeImports.Source(payload,null),UpdatedAt=updated.ToString("O")};
 static string RepoFile(string relative){for(var dir=new DirectoryInfo(AppContext.BaseDirectory);dir!=null;dir=dir.Parent){var path=Path.Combine(dir.FullName,relative);if(File.Exists(Path.Combine(dir.FullName,"UnifiedMediaHub.sln")))return path;}throw new FileNotFoundException(relative);}
 static int Port(){var l=new TcpListener(IPAddress.Loopback,0);l.Start();var port=((IPEndPoint)l.LocalEndpoint).Port;l.Stop();return port;}

 [Fact]public void BridgeSummarySeparatesSnapshotFromDownloadAndListCompleteness()
 {
  var job=Job(Parse(Body(kind:"saved_folder",folder:"Synthetic")),DateTimeOffset.UtcNow);
  job.Status="completed";job.Completeness="partial";job.ReasonCode=UserText.SafeCode("bridge_snapshot");
  Assert.Equal("bridge_snapshot",job.ReasonCode);
  foreach(var total in new[]{20,40,60,80,100,111})
  {
   var text=UserText.BridgeSummary(job,total,hasReceipts:false);
   Assert.Contains("本批已导入",text);Assert.Contains($"{total} 项",text);Assert.Contains("未确认全部",text);
   Assert.DoesNotContain("已完成",text);Assert.DoesNotContain("126",text);
  }
  // A new import may be joined to an open list with older receipts.
  Assert.Contains("本批已导入",UserText.BridgeSummary(job,111,hasReceipts:true));
  job.ReasonCode=null;
  var saved=UserText.BridgeSummary(job,111,hasReceipts:true);
  Assert.Contains("下载已完成",saved);Assert.Contains("未确认全部",saved);Assert.DoesNotContain("本批已导入",saved);
  job.Completeness="complete";
  Assert.DoesNotContain("未确认全部",UserText.BridgeSummary(job,111,hasReceipts:true));
 }
 [Theory]
 [InlineData("downloading")][InlineData("failed")][InlineData("needs_action")][InlineData("paused")][InlineData("scanning")]
 public void BridgeSummaryPreservesCurrentState(string status)
 {
  var job=Job(Parse(Body()),DateTimeOffset.UtcNow);
  job.Status=status;job.Completeness="unknown";job.ReasonCode="bridge_snapshot";
  var text=UserText.BridgeSummary(job,20,hasReceipts:false);
  Assert.Contains(UserText.Status(status),text);Assert.Contains("未确认全部",text);Assert.DoesNotContain("已导入",text);
 }
 [Fact]public void PayloadCarriesPagePathAndScriptVersion()
 {
  var current=Parse(Body(path:"/user/author-a/"));Assert.Equal("/user/author-a",current.PagePath);Assert.Equal("0.2.0",current.ScriptVersion);
  Assert.Null(Parse(Body(version:null)).ScriptVersion);
  foreach(var bad in new[]{"\"0.2\"","\"v0.2.0\"","\" 0.2.0\"","2"})Assert.Throws<InvalidDataException>(()=>Parse(Body(version:bad)));
 }
 [Fact]public void NextBatchFromTheSamePageJoinsTheOpenList()
 {
  var now=DateTimeOffset.UtcNow;var first=Parse(Body());var open=Job(first,now.AddMinutes(-30));
  Assert.Equal("/user/author-a",open.Source.Bridge!.PagePath);
  Assert.True(BridgeImports.Continues(open,Parse(Body(hrefId:"2234567890123456789")),now));
  Assert.True(BridgeImports.Continues(open,Parse(Body(version:null)),now));
  Assert.False(BridgeImports.Continues(open,Parse(Body(path:"/user/author-b")),now));
  Assert.False(BridgeImports.Continues(open,Parse(Body(kind:"liked")),now));
  Assert.False(BridgeImports.Continues(Job(first,now.AddHours(-13)),Parse(Body()),now));
  Assert.False(BridgeImports.Continues(null,first,now));
  Assert.False(BridgeImports.Continues(new HubJob{Source=new(){Platform="douyin",Kind="single"},UpdatedAt=now.ToString("O")},first,now));
  // Lists saved before page paths were recorded never absorb a new batch.
  var legacy=Job(first,now);legacy.Source.Bridge!.PagePath=null;Assert.False(BridgeImports.Continues(legacy,first,now));
  var folder=Parse(Body(kind:"saved_folder",folder:"甲"));Assert.False(BridgeImports.Continues(Job(folder,now),Parse(Body(kind:"saved_folder",folder:"乙")),now));
  Assert.True(BridgeImports.Continues(Job(folder,now),Parse(Body(kind:"saved_folder",folder:"甲")),now));
 }
 [Fact]public async Task JoinedBatchesKeepTheImportReasonEvenAfterAnEarlierDownload()
 {
  var root=Directory.CreateTempSubdirectory("umh-bridge-batches-");
  try
  {
   using var repo=new HubRepository(Path.Combine(root.FullName,"hub.db"));repo.Initialize();
   var worker=new FixtureRunner(async(request,emit,_)=>{
    foreach(var entry in request.BridgePayload!.Value.GetProperty("items").EnumerateArray())
    {
     var id=entry.GetProperty("hrefId").GetString()!;
     await emit(new(){Type="item",Item=new(){Platform="douyin",ContentId=id,SourceUrl="https://www.douyin.com/video/"+id,MediaResolved=true,
      Media=[new(){Index=1,Kind="image",Url="https://p3.douyinpic.com/synthetic.jpg"}]}});
    }
    await emit(new(){Type="complete",Status="completed",Completeness="partial",ReasonCode="bridge_snapshot"});
   });
   await using var hub=new HubCoordinator(repo,worker,new(){DataRoot=root.FullName,DownloadRoot=root.FullName});hub.Enable();
   HubJob? open=null;var total=0;
   foreach(var size in new[]{20,20,20,20,20,11})
   {
    var payload=BridgePayload.Parse(System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(new {
     bridgeVersion="1",platform="douyin",listKind="saved_folder",scriptVersion=BridgeUserScript.Version,
     page=new {path="/user/self",tab="favorite_folder"},folder=new {title="Synthetic",id="91"},
     items=Enumerable.Range(total+1,size).Select(i=>new {hrefId=i.ToString(),aweme=new {awemeId=i.ToString()}})
    }));
    var joined=BridgeImports.Continues(open,payload,DateTimeOffset.UtcNow);
    Assert.Equal(total>0,joined);
    open??=repo.CreateJob(BridgeImports.Source(payload,null),root.FullName);
    await hub.ImportBridgeAsync(open.Id,payload.Value);
    total+=size;
    Assert.Equal(total,repo.ListItems(open.Id).Count);
    BridgeImports.RecordBatch(repo,repo.GetJob(open.Id)!,payload,total,joined);
    open=repo.GetJob(open.Id)!;
    Assert.Equal(total,open.Source.Bridge!.ItemCount);
    Assert.Equal("bridge_snapshot",open.ReasonCode);
    var summary=UserText.BridgeSummary(open,total,repo.ListLatestReceipts(open.Id).Count>0);
    Assert.Contains("本批已导入",summary);Assert.Contains("未确认全部",summary);
    if(total==40)
    {
     repo.RecordReceipt(open.Id,new(){ContentKey="douyin:1",MediaIndex=1,FilePath=Path.Combine(root.FullName,"synthetic.jpg"),Status="completed"});
     repo.UpdateJob(open.Id,"completed",clearReason:true);
     open=repo.GetJob(open.Id)!;
     Assert.Contains("下载已完成",UserText.BridgeSummary(open,total,repo.ListLatestReceipts(open.Id).Count>0));
    }
   }
  }
  finally{root.Delete(true);}
 }
 [Fact]public void JoinedListCountsAllItsWorks()
 {
  var root=Path.Combine(Path.GetTempPath(),"umh-bridge-join-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
  try{using var repo=new HubRepository(Path.Combine(root,"hub.db"));repo.Initialize();var job=repo.CreateJob(BridgeImports.Source(Parse(Body()),null),root);
   repo.SetBridgeItemCount(job.Id,1399);Assert.Equal(1399,repo.GetJob(job.Id)!.Source.Bridge!.ItemCount);
   var other=repo.CreateJob(new SourceRequest{Platform="x",Kind="single",Url="https://x.com/a/status/1"},root);Assert.Throws<InvalidOperationException>(()=>repo.SetBridgeItemCount(other.Id,1));}
  finally{try{Directory.Delete(root,true);}catch(IOException){}}
 }
 [Fact]public void ShippedScriptMatchesTheRepositoryCopy()
 {
  var file=File.ReadAllText(RepoFile(Path.Combine("bridge","umh-douyin-bridge.user.js")));
  Assert.Equal(Regex.Match(file,@"^// @version[ \t]+(\S+)",RegexOptions.Multiline).Groups[1].Value,BridgeUserScript.Version);
  Assert.Contains($"const SCRIPT_VERSION='{BridgeUserScript.Version}';",file);
  Assert.Equal(file.ReplaceLineEndings(),BridgeUserScript.For(47631).ReplaceLineEndings());
 }
 [Fact]public void OlderScriptsAreFlagged()
 {
  Assert.True(BridgeUserScript.Outdated(null));Assert.True(BridgeUserScript.Outdated("0.1.4"));
  Assert.False(BridgeUserScript.Outdated(BridgeUserScript.Version));Assert.False(BridgeUserScript.Outdated("99.0.0"));
 }
 [Fact]public void InstallAndUpdateAddressesFollowTheListeningPort()
 {
  var text=BridgeUserScript.For(50123);
  Assert.Matches(new Regex(@"^// @updateURL[ \t]+http://localhost:50123/bridge/v1/douyin/umh-douyin-bridge\.user\.js\r?$",RegexOptions.Multiline),text);
  Assert.Matches(new Regex(@"^// @downloadURL[ \t]+http://localhost:50123/bridge/v1/douyin/umh-douyin-bridge\.user\.js\r?$",RegexOptions.Multiline),text);
  Assert.DoesNotContain("localhost:47631/",text);
  Assert.Equal("http://localhost:50123/bridge/v1/douyin/umh-douyin-bridge.user.js",BridgeUserScript.InstallUrl(50123));
 }
 [Fact]public async Task EndpointServesTheScriptToEdgeAndTampermonkeyButNotToWebPages()
 {
  var root=Path.Combine(Path.GetTempPath(),"umh-bridge-script-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
  try{var pairing=new BridgePairing(root);var imports=0;await using var endpoint=new BridgeEndpoint(pairing,(_p,_ct)=>{imports++;return Task.FromResult(new BridgeImportResult("unused",1));});var port=Port();endpoint.Start(port);
   using var client=new HttpClient(new HttpClientHandler{UseProxy=false});var url=BridgeUserScript.InstallUrl(port);
   using(var plain=await client.GetAsync(url)){Assert.Equal(HttpStatusCode.OK,plain.StatusCode);Assert.Equal("text/javascript",plain.Content.Headers.ContentType?.MediaType);var body=await plain.Content.ReadAsStringAsync();Assert.Contains("// ==UserScript==",body);Assert.Contains($"http://localhost:{port}/bridge/v1/douyin/umh-douyin-bridge.user.js",body);Assert.DoesNotContain(pairing.Token,body);}
   using(var update=new HttpRequestMessage(HttpMethod.Get,url+"?ts=1")){update.Headers.Add("Origin","chrome-extension://dhdgffkkebhmkfjojejmpbldmpobfkfo");using var r=await client.SendAsync(update);Assert.Equal(HttpStatusCode.OK,r.StatusCode);}
   foreach(var origin in new[]{"https://www.douyin.com","null","chrome-extension://bad/path"}){using var web=new HttpRequestMessage(HttpMethod.Get,url);web.Headers.TryAddWithoutValidation("Origin",origin);using var r=await client.SendAsync(web);Assert.Equal(HttpStatusCode.Forbidden,r.StatusCode);Assert.DoesNotContain("UserScript",await r.Content.ReadAsStringAsync());}
   using(var post=await client.PostAsync(url,new StringContent("{}",Encoding.UTF8,"application/json")))Assert.NotEqual(HttpStatusCode.OK,post.StatusCode);
   Assert.Equal(0,imports);}
  finally{try{Directory.Delete(root,true);}catch(IOException){}}
 }
 [Fact]public void ImportMessageSaysWhereTheBatchWentAndWhenTheScriptIsOld()
 {
  Assert.Equal("已收到 Edge 发来的 20 条。",UserText.BridgeImported(20,20,false,false));
  Assert.Contains("继续加载",UserText.BridgeImported(1000,1000,false,false));
  Assert.Equal("已把 Edge 发来的 399 条加到同一个清单，现在共 1399 条。",UserText.BridgeImported(399,1399,true,false));
  var old=UserText.BridgeImported(1000,1000,false,true);Assert.Contains("旧版",old);Assert.Contains("安装或更新脚本",old);Assert.DoesNotContain("继续加载",old);
 }
}
