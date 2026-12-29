using System.Text.Json;
using Microsoft.Data.Sqlite;
using UnifiedMediaHub.Core;
using Xunit;

namespace UnifiedMediaHub.Tests;
// A list scanned before the save location was changed in Settings still downloaded to the old location
// (on a disconnected drive it simply failed). Now a download goes to the location set in Settings,
// unless this task already saved files to a location that is still reachable.
public sealed class DownloadRootTests : IDisposable
{
    readonly string root=Path.Combine(Path.GetTempPath(),"UMH-download-root",Guid.NewGuid().ToString("N"));
    static readonly string Missing=Enumerable.Range('D','Z'-'D'+1).Select(c=>(char)c).Reverse().First(c=>!Directory.Exists(c+@":\"))+@":\统一媒体下载";
    static ContentItem Item(string id)=>new(){Key="x:"+id,Platform="x",ContentId=id,Author="alice",SourceUrl="https://x.com/alice/status/"+id,MediaResolved=true,Selected=true,Media=[new(){Index=1,Kind="image",Extension="jpg"}]};
    HubRepository Open(){Directory.CreateDirectory(root);var repo=new HubRepository(Path.Combine(root,"hub.db"));repo.Initialize();return repo;}

    async Task<(List<string> Roots,HubJob Job)> Download(HubRepository repo,string scannedRoot,string settingsRoot,DownloadReceipt? earlier=null)
    {
        var roots=new List<string>();
        var runner=new FixtureRunner(async(request,emit,_)=>{using var json=JsonDocument.Parse(JsonSerializer.Serialize(request,HubJson.Options));roots.Add(json.RootElement.GetProperty("paths").GetProperty("downloadRoot").GetString()!);await emit(new(){Type="complete",Status="completed",Completeness="partial"});});
        var job=repo.CreateJob(new(){Platform="x",Kind="profile",Url="https://x.com/alice"},scannedRoot);repo.UpsertItems(job.Id,[Item("1"),Item("2")]);
        if(earlier!=null)repo.RecordReceipt(job.Id,earlier);
        await using var hub=new HubCoordinator(repo,runner,new(){DataRoot=root,DownloadRoot=root,EngineRoot=root,BrowserExecutable=Path.Combine(root,"browser.exe")}){CurrentDownloadRoot=()=>settingsRoot};
        hub.Enable();await hub.Submit(job.Id,"download");
        return (roots,repo.GetJob(job.Id)!);
    }

    [Fact]
    public async Task ListScannedForADisconnectedDriveDownloadsToTheLocationNowInSettings()
    {
        using var repo=Open();var chosen=Path.Combine(root,"桌面");
        var (roots,job)=await Download(repo,Missing,chosen);
        Assert.Equal(chosen,Assert.Single(roots));Assert.Equal(chosen,job.DownloadRoot);Assert.NotEqual("download_root_unavailable",job.ReasonCode);
    }
    [Fact]
    public async Task ChangingTheLocationBeforeTheFirstDownloadIsHonoured()
    {
        using var repo=Open();var old=Path.Combine(root,"旧");var chosen=Path.Combine(root,"新");
        var (roots,job)=await Download(repo,old,chosen);
        Assert.Equal(chosen,Assert.Single(roots));Assert.Equal(chosen,job.DownloadRoot);
        Assert.Equal(chosen,HubCoordinator.NextDownloadRoot(repo.GetJob(job.Id)!,[],chosen));
    }
    [Fact]
    public async Task ATaskThatAlreadySavedFilesKeepsItsReachableLocation()
    {
        using var repo=Open();var old=Path.Combine(root,"旧");var chosen=Path.Combine(root,"新");
        var saved=new DownloadReceipt{ContentKey="x:1",MediaIndex=1,FilePath=Path.Combine(old,"x","a.jpg"),Bytes=3,Sha256=new string('a',64),Status="completed"};
        var (roots,job)=await Download(repo,old,chosen,saved);
        Assert.Equal(old,Assert.Single(roots));Assert.Equal(old,job.DownloadRoot);
        Assert.Equal(old,HubCoordinator.NextDownloadRoot(job,[saved],chosen));
    }
    [Fact]
    public async Task ATaskWhoseEarlierLocationIsGoneMovesToTheLocationInSettings()
    {
        using var repo=Open();var chosen=Path.Combine(root,"新");
        var saved=new DownloadReceipt{ContentKey="x:1",MediaIndex=1,FilePath=Path.Combine(Missing,"x","a.jpg"),Bytes=3,Sha256=new string('a',64),Status="completed"};
        var (roots,job)=await Download(repo,Missing,chosen,saved);
        Assert.Equal(chosen,Assert.Single(roots));Assert.Equal(chosen,job.DownloadRoot);
    }
    [Fact]
    public async Task WhenSettingsPointToADisconnectedDriveTheMessageNamesItAndSaysWhatToDo()
    {
        using var repo=Open();
        var (roots,job)=await Download(repo,Missing,Missing);
        Assert.Empty(roots);Assert.Equal("download_root_unavailable",job.ReasonCode);Assert.Contains(Missing,job.Message);Assert.Contains("再点下载",job.Message);Assert.DoesNotContain("重新扫描",job.Message);
    }
    public void Dispose(){SqliteConnection.ClearAllPools();if(Directory.Exists(root))Directory.Delete(root,true);}
}
