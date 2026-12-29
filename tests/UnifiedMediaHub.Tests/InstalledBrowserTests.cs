using UnifiedMediaHub.Core.Runtime;
using UnifiedMediaHub.Core;
using UnifiedMediaHub.Tests;
using Xunit;
public class InstalledBrowserTests {
    [Theory]
    [InlineData("x","single","download")]
    [InlineData("douyin","saved_folder","scan")]
    [InlineData("telegram","chat","login")]
    [InlineData("telegram","chat","loginQr")]
    [InlineData("telegram","chat","listChats")]
    [InlineData("telegram","chat","scan")]
    [InlineData("telegram","chat","download")]
    [InlineData("douyin","bridge","importBridge")]
    [InlineData("douyin","bridge","download")]
    public void MissingBrowserStillAllowsNonBrowserRequests(string platform,string kind,string operation)
    {
        var request=new WorkerRequest{Operation=operation,Source=new(){Platform=platform,Kind=kind}};
        if (operation=="download" && platform!="x") request.Items=[new(){Platform=platform,MediaResolved=true,Media=[new(){Index=1,Kind="image"}]}];
        Assert.Null(InstalledBrowser.Prepare(request,false,_=>false));
        Assert.True(Path.IsPathFullyQualified(request.Paths.BrowserExecutable));
    }

    [Theory]
    [InlineData("x","profile","login")]
    [InlineData("x","profile","scan")]
    [InlineData("x","profile","download")]
    [InlineData("douyin","single","download")]
    [InlineData("xiaohongshu","saved_folders","listFolders")]
    [InlineData("xiaohongshu","saved_folder","scan")]
    public void MissingBrowserEndsOnlyBrowserRequestsAndRechecksOnRetry(string platform,string kind,string operation)
    {
        var request=new WorkerRequest{RequestId=Guid.NewGuid().ToString("N"),Operation=operation,Source=new(){Platform=platform,Kind=kind}};
        if (operation=="download") request.Items=[new(){Platform=platform,MediaResolved=true,Media=[new(){Index=1,Kind="image"}]}];
        var stop=InstalledBrowser.Prepare(request,false,_=>false);
        Assert.NotNull(stop);
        Assert.Equal(request.RequestId,stop.RequestId);
        Assert.Equal("needs_action",stop.Status);
        Assert.Equal("browser_not_installed",stop.ReasonCode);
        Assert.Null(InstalledBrowser.Prepare(request,false,p=>p.EndsWith("chrome.exe",StringComparison.Ordinal)));
        Assert.EndsWith("chrome.exe",request.Paths.BrowserExecutable);
    }

    [Fact]
    public async Task BrowserUnavailableEndsScanWithoutInteractivePromptAndDoesNotBlockNextTask()
    {
        var root=Directory.CreateTempSubdirectory("umh-browser-");
        try
        {
            using var repo=new HubRepository(Path.Combine(root.FullName,"hub.db"));
            repo.Initialize();
            var web=repo.CreateJob(new(){Platform="x",Kind="profile",Url="https://x.com/example"},root.FullName);
            var tg=repo.CreateJob(new(){Platform="telegram",Kind="chat",Url="https://t.me/example",AccountId="123"},root.FullName);
            var submitted=new List<string>();
            var runner=new FixtureRunner(async (request,emit,_)=>{
                var stop=InstalledBrowser.Prepare(request,false,path=>false);
                if(stop!=null){await emit(stop);return;}
                submitted.Add(request.Source.Platform);
                if(request.Source.Platform=="telegram")await emit(new(){Type="account",Platform="telegram",AccountId="123",Authenticated=true});
                await emit(new(){Type="complete",Status="completed",Completeness="complete"});
            });
            await using var hub=new HubCoordinator(repo,runner,new(){DataRoot=root.FullName,DownloadRoot=root.FullName});
            hub.Enable();
            await hub.Submit(web.Id,"scan");
            Assert.Equal("needs_action",repo.GetJob(web.Id)!.Status);
            Assert.Equal("browser_not_installed",repo.GetJob(web.Id)!.ReasonCode);
            Assert.False(hub.AwaitingInput);
            await hub.Submit(tg.Id,"scan");
            Assert.Equal("completed",repo.GetJob(tg.Id)!.Status);
            Assert.Equal(["telegram"],submitted);
        }
        finally {root.Delete(true);}
    }
    [Fact] public void SelectSystemBrowsersOnlyAndDeferFailureForUnrelatedJobs(){
        Assert.Equal(@"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", InstalledBrowser.Choose(false, _=>true));
        Assert.Equal(@"C:\Program Files\Google\Chrome\Application\chrome.exe", InstalledBrowser.Choose(false, p=>p.EndsWith("chrome.exe")));
        Assert.Equal("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", InstalledBrowser.Choose(true, _=>true));
        Assert.Equal("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", InstalledBrowser.Choose(true, p=>p.EndsWith("Edge")));
        Assert.True(Path.IsPathFullyQualified(InstalledBrowser.Choose(false, _=>false)));
    }
}
