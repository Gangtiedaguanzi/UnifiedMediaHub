using System.Text.Json;using UnifiedMediaHub.Core;using Xunit;
namespace UnifiedMediaHub.Tests;
// Douyin videos come with other CDN lines; the manager keeps them with the item so a later download can switch lines.
public sealed class MediaLinesTests
{
 [Fact]public void OnlyUpToTwoPlainWebAddressesAreKept()
 {
  Assert.Equal(["https://v3-dy-o.zjcdn.com/a.mp4","http://v9.zjcdn.com/a.mp4"],MediaAsset.CleanAlternates(["https://v3-dy-o.zjcdn.com/a.mp4","javascript:alert(1)","https://v3-dy-o.zjcdn.com/a.mp4","",new UriBuilder("https","v1.zjcdn.com"){UserName="user",Password="pw",Path="a.mp4"}.Uri.AbsoluteUri,"http://v9.zjcdn.com/a.mp4","https://v5.zjcdn.com/a.mp4"]));
  Assert.Null(MediaAsset.CleanAlternates(["file:///C:/x.mp4",new string('a',9000),null]));Assert.Null(MediaAsset.CleanAlternates(null));
 }
 [Fact]public void LinesTravelInTheWorkerJsonAndAreLeftOutWhenAbsent()
 {
  Assert.Contains("\"alternates\":[\"https://v3-dy-o.zjcdn.com/a.mp4\"]",JsonSerializer.Serialize(new MediaAsset{Index=1,Kind="video",Url="https://v26.zjcdn.com/a.mp4",Alternates=["https://v3-dy-o.zjcdn.com/a.mp4"]},HubJson.Options));
  Assert.DoesNotContain("alternates",JsonSerializer.Serialize(new MediaAsset{Index=1,Kind="video",Url="https://v26.zjcdn.com/a.mp4"},HubJson.Options));
 }
 [Fact]public void AFreshSendReplacesTheLinesAndAMissingUrlKeepsTheOldOnes()
 {
  var root=Path.Combine(Path.GetTempPath(),"umh-lines-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
  try{
   using var repo=new HubRepository(Path.Combine(root,"hub.db"));repo.Initialize();var job=repo.CreateJob(new(){Platform="douyin",Kind="profile",Url="https://www.douyin.com/user/synthetic"},root);
   ContentItem Item(string? url,List<string>? lines)=>new(){Platform="douyin",ContentId="1",SourceUrl="https://www.douyin.com/video/1",MediaResolved=url!=null,Media=[new(){Index=1,Kind="video",Url=url,Alternates=lines}]};
   repo.UpsertItems(job.Id,[Item("https://v26.zjcdn.com/old.mp4",["https://v3-dy-o.zjcdn.com/old.mp4"])]);
   repo.UpsertItems(job.Id,[Item("https://v26.zjcdn.com/new.mp4",["https://v3-dy-o.zjcdn.com/new.mp4"])]);
   var media=Assert.Single(Assert.Single(repo.ListItems(job.Id)).Media);Assert.Equal("https://v26.zjcdn.com/new.mp4",media.Url);Assert.Equal(["https://v3-dy-o.zjcdn.com/new.mp4"],media.Alternates);
   repo.UpsertItems(job.Id,[Item(null,null)]);
   media=Assert.Single(Assert.Single(repo.ListItems(job.Id)).Media);Assert.Equal("https://v26.zjcdn.com/new.mp4",media.Url);Assert.Equal(["https://v3-dy-o.zjcdn.com/new.mp4"],media.Alternates);
  }finally{Directory.Delete(root,true);}
 }
}
