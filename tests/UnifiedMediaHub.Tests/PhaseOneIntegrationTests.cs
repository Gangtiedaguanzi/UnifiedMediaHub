using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using UnifiedMediaHub.Core;
using UnifiedMediaHub.Core.Runtime;
using Xunit;

namespace UnifiedMediaHub.Tests;

public sealed class PhaseOneIntegrationTests : IDisposable
{
    readonly string root=Path.Combine(Path.GetTempPath(),"umh-p1-"+Guid.NewGuid().ToString("N"));
    readonly HubRepository repo;
    public PhaseOneIntegrationTests()
    {
        Directory.CreateDirectory(root);
        repo=new(Path.Combine(root,"hub.db"));
        repo.Initialize();
    }
    public void Dispose(){repo.Dispose();SqliteConnection.ClearAllPools();Directory.Delete(root,true);}
    HubCoordinator Make(FixtureRunner runner)=>new(repo,runner,new(){DataRoot=root,DownloadRoot=root,EngineRoot=root,BrowserExecutable=Path.Combine(root,"test.exe")});
    HubJob Job(string platform="xiaohongshu",string kind="single")
    {
        var url=platform=="kuaishou"?"https://www.kuaishou.com/short-video/abc":"https://www.xiaohongshu.com/explore/abc?xsec_token=fixture";
        var job=repo.CreateJob(new(){Platform=platform,Kind=kind,Url=url},root);
        repo.UpsertItems(job.Id,[new(){Key=platform+":abc",Platform=platform,ContentId="abc",SourceUrl=url,Title="not needed for captions",MediaResolved=true,Media=[new(){Index=1,Kind="image",Extension="jpg"}]}]);
        return job;
    }
    DownloadReceipt Saved(string platform="xiaohongshu")
    {
        var file=Path.Combine(root,"fixture.jpg");
        File.WriteAllBytes(file,[1,2,3]);
        return new(){ContentKey=platform+":abc",MediaIndex=1,MediaKind="image",FilePath=file,Bytes=3,Sha256=Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(file))),Status="completed"};
    }
    [Fact]
    public async Task AlreadyVerifiedMediaCanReceiveOnlyTheRequestedCaption()
    {
        var job=Job();repo.RecordReceipt(job.Id,Saved());
        var runner=new FixtureRunner(async(r,emit,ct)=>{
            await emit(new(){Type="progress",RequestId=r.RequestId,Phase="caption_saved",Current=1,Total=1});
            await emit(new(){Type="complete",RequestId=r.RequestId,Status="completed",Completeness="unknown"});
        });
        await using var hub=Make(runner);hub.Enable();
        await hub.Submit(job.Id,"download");Assert.Empty(runner.Requests);
        await hub.SubmitDownload(job.Id,true);
        var pass=Assert.Single(runner.Requests);
        Assert.True(pass.CaptionsOnly);
        var note=Assert.Single(pass.Items!);
        Assert.Equal("abc",note.ContentId);Assert.True(note.MediaResolved);Assert.Empty(note.Media);Assert.Empty(note.Title);
        using var json=JsonDocument.Parse(JsonSerializer.Serialize(pass,HubJson.Options));
        Assert.False(json.RootElement.TryGetProperty("captionsOnly",out _));
        Assert.Equal("needs_action",InstalledBrowser.Prepare(pass,false,_=>false)?.Status);
        Assert.Equal("completed",repo.GetJob(job.Id)!.Status);
        Assert.Equal("skipped",Assert.Single(repo.ListLatestReceipts(job.Id)).Status);
        await hub.SubmitDownload(job.Id,false);
        Assert.Single(runner.Requests);
    }
    [Theory]
    [InlineData(false,true)]
    [InlineData(true,false)]
    public async Task MediaAndCaptionFailuresRemainIndependent(bool mediaFails,bool captionFails)
    {
        var job=Job();
        var runner=new FixtureRunner(async(r,emit,ct)=>{
            if(r.CaptionsOnly){
                if(captionFails)throw new IOException("private-detail-must-not-escape");
                await emit(new(){Type="progress",RequestId=r.RequestId,Phase="caption_saved",Current=1,Total=1});
            }
            else if(!mediaFails)await emit(new(){Type="receipt",RequestId=r.RequestId,Receipt=Saved()});
            await emit(new(){Type="complete",RequestId=r.RequestId,Status="completed",Completeness="unknown"});
        });
        await using var hub=Make(runner);hub.Enable();await hub.SubmitDownload(job.Id,true);
        Assert.Equal(new[]{false,true},runner.Requests.Select(r=>r.CaptionsOnly));
        var expected=mediaFails?"failed":"completed";
        Assert.Equal(expected,repo.GetJob(job.Id)!.Status);
        Assert.Equal(expected,Assert.Single(repo.ListLatestReceipts(job.Id)).Status);
    }
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ExpiredNoteSourceOnlyStopsThePassThatNeedsIt(bool saved)
    {
        var job=Job();
        if(saved)repo.RecordReceipt(job.Id,Saved());
        var runner=new FixtureRunner(async(r,emit,ct)=>{
            await emit(new(){Type="needs_action",Code="xhs_source_refresh",RequestId=r.RequestId});
            await emit(new(){Type="complete",RequestId=r.RequestId,ReasonCode="xhs_source_refresh",Status="needs_action",Completeness="partial"});
        });
        await using var hub=Make(runner);hub.Enable();
        await hub.SubmitDownload(job.Id,true);
        Assert.Equal(saved,Assert.Single(runner.Requests).CaptionsOnly);
        Assert.Equal("xhs_source_refresh",UserText.SafeCode("xhs_source_refresh"));
        var state=repo.GetJob(job.Id)!;
        if(saved){
            Assert.Equal("completed",state.Status);
            Assert.Equal("skipped",Assert.Single(repo.ListLatestReceipts(job.Id)).Status);
        }else{
            Assert.Equal("needs_action",state.Status);
            Assert.Equal("xhs_source_refresh",state.ReasonCode);
            Assert.Empty(repo.ListReceipts(job.Id));
        }
    }

    [Fact]
    public async Task KuaishouCannotQueueLoginListingOrText()
    {
        var job=Job("kuaishou");var listing=Job("kuaishou","profile");
        var runner=new FixtureRunner();await using var hub=Make(runner);hub.Enable();
        await Assert.ThrowsAsync<InvalidOperationException>(()=>hub.Submit(job.Id,"login"));
        await Assert.ThrowsAsync<InvalidOperationException>(()=>hub.Submit(listing.Id,"scan"));
        await Assert.ThrowsAsync<InvalidOperationException>(()=>hub.SubmitDownload(job.Id,true));
        Assert.Empty(runner.Requests);
    }
    [Theory]
    [InlineData("save_forbidden")]
    [InlineData("save_permission_unknown")]
    public async Task KuaishouPermissionStopsAreRetainedWithoutReceipts(string code)
    {
        var job=Job("kuaishou");
        var runner=new FixtureRunner(async(r,emit,ct)=>{
            await emit(new(){Type="needs_action",Code=code});
            await emit(new(){Type="complete",ReasonCode=code,Status="needs_action",Completeness="partial"});
        });
        await using var hub=Make(runner);hub.Enable();await hub.Submit(job.Id,"download");
        Assert.Equal("needs_action",repo.GetJob(job.Id)!.Status);Assert.Equal(code,repo.GetJob(job.Id)!.ReasonCode);
        Assert.Empty(repo.ListReceipts(job.Id));Assert.Single(runner.Requests);
    }
    [Fact]
    public void ExplicitBoardSizeIsSeparateFromDirectoryCap()
    {
        var directory=new SourceRequest{Platform="xiaohongshu",Kind="saved_folders",AccountId="fixture",MaxItems=1000};
        var board=new WorkerFolder{Id="board",Title="test"};
        Assert.Equal(50,SavedFolders.DirectoryLimit(directory));
        Assert.Equal(50,SavedFolders.Select(directory,board).MaxItems);
        foreach(var size in new[]{1,49,50,51,1000})Assert.Equal(size,SavedFolders.Select(directory,board,size).MaxItems);
        Assert.Throws<ArgumentOutOfRangeException>(()=>SavedFolders.Select(directory,board,1001));
    }
    [Fact]
    public async Task ShortShareRescanDoesNotAppendAnUnrelatedWork()
    {
        var job=repo.CreateJob(new(){Platform="kuaishou",Kind="single",Url="https://v.kuaishou.com/sample"},root);
        var id="first";
        var runner=new FixtureRunner(async(r,emit,ct)=>{
            await emit(new(){Type="item",RequestId=r.RequestId,Item=new(){Platform="kuaishou",ContentId=id,SourceUrl="https://www.kuaishou.com/photo/"+id,MediaResolved=true,Media=[new(){Index=1,Kind="video"}]}});
            await emit(new(){Type="complete",RequestId=r.RequestId,Status="completed",Completeness="complete"});
        });
        await using var hub=Make(runner);hub.Enable();await hub.Submit(job.Id,"scan");
        Assert.Equal("first",Assert.Single(repo.ListItems(job.Id)).ContentId);
        id="second";await hub.Submit(job.Id,"scan");
        Assert.Equal("source_changed",repo.GetJob(job.Id)!.ReasonCode);
        Assert.Equal("first",Assert.Single(repo.ListItems(job.Id)).ContentId);
    }
    [Fact]
    public async Task KuaishouLargerPhotoCannotBeSatisfiedByASmallerVerifiedFile()
    {
        var job=Job("kuaishou");
        var receipt=Saved("kuaishou");
        var png=Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");
        File.WriteAllBytes(receipt.FilePath,png);
        receipt.Bytes=png.Length;receipt.Sha256=Convert.ToHexString(SHA256.HashData(png));
        repo.RecordReceipt(job.Id,receipt);
        var updated=Assert.Single(repo.ListItems(job.Id));
        var runner=new FixtureRunner();
        await using var hub=Make(runner);hub.Enable();
        updated.Media[0].Width=1;updated.Media[0].Height=1;
        repo.UpsertItems(job.Id,[updated]);
        await hub.Submit(job.Id,"download");
        Assert.Empty(runner.Requests);
        updated.Media[0].Width=1080;updated.Media[0].Height=1440;
        repo.UpsertItems(job.Id,[updated]);
        await hub.Submit(job.Id,"download");
        var asset=Assert.Single(Assert.Single(Assert.Single(runner.Requests).Items!).Media);
        Assert.Null(asset.ReuseFrom);Assert.Equal(1080,asset.Width);
        Assert.Equal(png,File.ReadAllBytes(receipt.FilePath));
    }
    [Fact]
    public async Task KuaishouRescanDoesNotSubstituteAReceiptWithADifferentDeclaredLength()
    {
        var job=Job("kuaishou");
        var old=Saved("kuaishou");
        repo.RecordReceipt(job.Id,old);
        var updated=Assert.Single(repo.ListItems(job.Id));
        updated.Media[0].ExpectedBytes=old.Bytes;
        repo.UpsertItems(job.Id,[updated]);
        var runner=new FixtureRunner();
        await using var hub=Make(runner);hub.Enable();
        await hub.Submit(job.Id,"download");
        Assert.Empty(runner.Requests);
        updated.Media[0].ExpectedBytes=old.Bytes+10;
        repo.UpsertItems(job.Id,[updated]);
        await hub.Submit(job.Id,"download");
        var asset=Assert.Single(Assert.Single(Assert.Single(runner.Requests).Items!).Media);
        Assert.Null(asset.ReuseFrom);
        Assert.Equal(old.Bytes+10,asset.ExpectedBytes);
        Assert.Equal(old.Bytes,new FileInfo(old.FilePath).Length);
    }
    [Fact]
    public async Task KuaishouOldImageCannotStandInForAVideoAtTheSameIndex()
    {
        var job=Job("kuaishou");repo.RecordReceipt(job.Id,Saved("kuaishou"));
        var updated=Assert.Single(repo.ListItems(job.Id));updated.Media=[new(){Index=1,Kind="video",Extension="mp4"}];
        repo.UpsertItems(job.Id,[updated]);
        Assert.Empty(repo.ListLatestReceipts(job.Id));
        var runner=new FixtureRunner();await using var hub=Make(runner);hub.Enable();await hub.Submit(job.Id,"download");
        var asset=Assert.Single(Assert.Single(Assert.Single(runner.Requests).Items!).Media);
        Assert.Equal("video",asset.Kind);Assert.Null(asset.ReuseFrom);
        Assert.Equal("failed",repo.GetJob(job.Id)!.Status);
    }
    [Theory]
    [InlineData("work_unresolved",2)]
    [InlineData("rate_limited",1)]
    [InlineData("auth_required",1)]
    [InlineData("challenge",1)]
    public async Task CaptionOnlyForUnresolvedMediaNeverContinuesThroughAnAccountBarrier(string reason,int passes)
    {
        var job=Job();var runner=new FixtureRunner(async(r,emit,ct)=>{
            if(!r.CaptionsOnly){
                await emit(new(){Type="needs_action",Code=reason,RequestId=r.RequestId});
                await emit(new(){Type="complete",RequestId=r.RequestId,ReasonCode=reason,Status="needs_action",Completeness="partial"});
                return;
            }
            await emit(new(){Type="progress",RequestId=r.RequestId,Phase="caption_saved",Current=1,Total=1});
            await emit(new(){Type="complete",RequestId=r.RequestId,Status="completed",Completeness="unknown"});
        });
        await using var hub=Make(runner);hub.Enable();await hub.SubmitDownload(job.Id,true);
        Assert.Equal(passes,runner.Requests.Count);
        if(passes==2)Assert.True(runner.Requests[1].CaptionsOnly);
        Assert.Equal("needs_action",repo.GetJob(job.Id)!.Status);
        Assert.Equal(reason,repo.GetJob(job.Id)!.ReasonCode);
        Assert.Empty(repo.ListReceipts(job.Id));
    }

    [Fact]
    public async Task KuaishouRetryPreservesFullLayoutWhileRequestingOnlyMissingMedia()
    {
        var job=Job("kuaishou");var original=Assert.Single(repo.ListItems(job.Id));
        original.Media.Add(new(){Index=2,Kind="video",Extension="mp4"});repo.UpsertItems(job.Id,[original]);
        repo.RecordReceipt(job.Id,Saved("kuaishou"));
        var runner=new FixtureRunner();await using var hub=Make(runner);hub.Enable();await hub.Submit(job.Id,"download");
        var request=Assert.Single(runner.Requests);
        Assert.Equal("iv",request.KuaishouLayout);
        Assert.Equal(2,Assert.Single(Assert.Single(request.Items!).Media).Index);
    }
}
