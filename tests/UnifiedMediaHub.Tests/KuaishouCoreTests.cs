using System.Net;
using UnifiedMediaHub.Core;
using UnifiedMediaHub.Core.Runtime;
using Xunit;

namespace UnifiedMediaHub.Tests;

public sealed class KuaishouCoreTests
{
    [Theory]
    [InlineData("[https://v.kuaishou.com/Test_A](https://v.kuaishou.com/Test_A)", "https://v.kuaishou.com/Test_A")]
    [InlineData("https://v.kuaishou.com/Test_A。", "https://v.kuaishou.com/Test_A")]
    [InlineData("https://v.kuaishou.com/Test_A，复制链接打开快手", "https://v.kuaishou.com/Test_A")]
    [InlineData("分享 https://v.kuaishou.com/Test_A，打开快手看看！", "https://v.kuaishou.com/Test_A")]
    [InlineData("[https://www.kuaishou.com/photo/A?photoId=A&shareId=test](https://www.kuaishou.com/photo/A?photoId=A&shareId=test)", "https://www.kuaishou.com/photo/A")]
    public void CopiedKuaishouLinkStillIdentifiesOneWork(string text, string expected)
    {
        Assert.True(SourceClassifier.TryClassify(text, out var source, out var error), error);
        Assert.Equal(("kuaishou", "single", expected), (source!.Platform, source.Kind, source.Url));
    }

    [Theory]
    [InlineData("[https://v.kuaishou.com/A](https://v.kuaishou.com/B)")]
    [InlineData("https://v.kuaishou.com/A，打开快手https://v.kuaishou.com/B")]
    [InlineData("https://v.kuaishou.com/A。/B")]
    [InlineData("https://v.kuaishou.com/A，打开快手#B")]
    [InlineData("https://www.kuaishou.com/photo/A，打开快手?photoId=B")]
    [InlineData("[https://v.kuaishou.com/A](https://v.kuaishou.com/a)")]
    [InlineData("[https://v.kuaishou.com/A](https://other.example/A)")]
    [InlineData("[https://www.kuaishou.com/photo/A?photoId=B](https://www.kuaishou.com/photo/A?photoId=B)")]
    [InlineData("[https://v.kuaishou.com/A](https://v.kuaishou.com/A) https://v.kuaishou.com/B")]
    [InlineData("https://www.kuaishou.com/photo/A?photoId=B")]
    [InlineData("https://www.kuaishou.com/short-video/A?photoId=A&photoId=B")]
    [InlineData("https://www.kuaishou.com/photo/A?%70hotoId=B")]
    [InlineData("https://www.kuaishou.com/photo/A?PhotoId=B")]
    public void RejectConflictingWorkBeforeDiscardingTrackingParameters(string url)
    {
        Assert.False(SourceClassifier.TryClassify(url, out var source, out _));
        Assert.Null(source);
    }

    [Fact]
    public void MatchingWorkQueryIsAcceptedWithoutPersistingTrackingData()
    {
        const string url = "https://www.kuaishou.com/short-video/Ab_1";
        Assert.True(SourceClassifier.TryClassify(url + "?photoId=Ab_1&shareId=abc", out var source, out _));
        Assert.Equal(url,source!.Url);
    }

    [Theory]
    [InlineData("https://www.kuaishou.com/short-video/AB-_12")]
    [InlineData("https://www.kuaishou.com/photo/Ab/")]
    [InlineData("https://v.kuaishou.com/K_1")]
    [InlineData("https://www.kuaishou.com:443/f/K-2/")]
    public void DirectAndSingleShareUseTheSameSingleItemRoute(string url)
    {
        foreach (var input in new[] { url, $"复制打开快手「{url}」查看", $"快手分享 {url}。 查看" })
        {
            Assert.True(SourceClassifier.TryClassify(input, out var source, out var error), error);
            Assert.Equal("kuaishou", source!.Platform);
            Assert.Equal("single", source.Kind);
            Assert.Equal(url, source.Url);
        }
    }

    [Theory]
    [InlineData("https://www.kuaishou.com/photo/A")]
    [InlineData("https://v.kuaishou.com/Ab_C/")]
    public void SharingParametersAreNeverPersistedInJobs(string url)
    {
        Assert.True(SourceClassifier.TryClassify("分享 " + url + "?shareId=s%2B1&tracking=abc", out var source, out _));
        Assert.Equal(url, source!.Url);
    }

    [Theory]
    [InlineData("https://v.m.chenzhongtech.com/fw/photo/Synthetic_1?photoId=Synthetic_1")]
    [InlineData("分享 https://v.m.chenzhongtech.com/fw/photo/Synthetic_1?photoId=Synthetic_1 打开快手")]
    [InlineData("https://www.kuaishou.com.evil.test/photo/a")]
    [InlineData("https://kuaishou.com/photo/a")]
    [InlineData("https://www.kuaishou.com/")]
    [InlineData("https://v.kuaishou.com/?abc")]
    [InlineData("https://www.kuaishou.com:8443/photo/a")]
    [InlineData("https://name:secret@" + "www.kuaishou.com/photo/a")]
    [InlineData("https://@www.kuaishou.com/photo/a")]
    [InlineData("http://v.kuaishou.com/a")]
    [InlineData("https://www.kuaishou.com/photo/a#hash")]
    [InlineData("https://v.kuaishou.com/A?next=https://v.kuaishou.com/B")]
    [InlineData("分享 https://v.kuaishou.com/A?ab\\cd")]
    [InlineData("https://www.kuaishou.com/PHOTO/a")]
    [InlineData("https://www.kuaishou.com/photo/a/../b")]
    [InlineData("https://www.kuaishou.com/no/%2e%2e/photo/a")]
    [InlineData("https://www.kuaishou.com/photo//a")]
    [InlineData("https://www.kuaishou.com/photo/%61")]
    [InlineData("https://www.kuaishou.com/short-video/a%2Fb")]
    [InlineData(@"https://www.kuaishou.com/photo\a")]
    [InlineData("https://v.kuaishou.com/f/a")]
    [InlineData("https://www.kuaishou.com/f/a//")]
    [InlineData("分享 https://v.kuaishou.com/a 和 https://v.kuaishou.com/b")]
    [InlineData("分享 https://example.test/?next=https://v.kuaishou.com/a")]
    [InlineData("分享 ftp://example.test/https://v.kuaishou.com/a")]
    [InlineData("分享 javascript:https://v.kuaishou.com/a")]
    [InlineData("分享 javascript:open?u=https://v.kuaishou.com/a")]
    [InlineData("分享 https://v.kuaishou.com/A\t/b")]
    public void AmbiguousInputsNeverBecomeJobs(string input)
    {
        Assert.False(SourceClassifier.TryClassify(input, out var source, out _));
        Assert.Null(source);
    }

    [Fact]
    public void UnsupportedListsStaySeparateAndNeverCreateAnAuthorAction()
    {
        var reasons = new HashSet<string?>();
        foreach (var path in new[] { "profile/A", "liked", "saved", "saved_folder/B" })
        {
            var url = "https://www.kuaishou.com/" + path;
            Assert.False(SourceClassifier.TryClassify(url, out var source, out var reason));
            Assert.Null(source);
            Assert.False(string.IsNullOrWhiteSpace(reason));
            Assert.True(reasons.Add(reason));
            Assert.False(AuthorSources.TryGet(new() { Platform = "kuaishou", AuthorUrl = url }, out _));
        }
    }

    [Fact]
    public void IdentityRejectsOtherWorksAndUnresolvedShortLinks()
    {
        var item = new ContentItem { Platform = "kuaishou", ContentId = "A", SourceUrl = "https://www.kuaishou.com/photo/A" };
        Assert.Equal("kuaishou:A", ContentIdentity.KeyFor(item));
        foreach (var link in new[] { "https://www.kuaishou.com/short-video/a", "https://v.kuaishou.com/A", "https://example.test/photo/A" })
        {
            item.SourceUrl = link;
            Assert.Throws<ArgumentException>(() => ContentIdentity.KeyFor(item));
        }
        Assert.False(SourceClassifier.TryClassify("https://v.kuaishou.com/A?" + new string('a', 4096), out _, out _));
    }

    [Fact]
    public void IdentityAndLinksShareCaseSensitiveBoundedIds()
    {
        static string Key(string id) => ContentIdentity.KeyFor(new() { Platform = "kuaishou", ContentId = id });
        foreach (var id in new[] { "A", "a", "A-b_C", new string('a', 64) })
        {
            Assert.Equal("kuaishou:" + id, Key(id));
            Assert.True(SourceClassifier.TryClassify("https://v.kuaishou.com/" + id, out _, out _));
        }
        foreach (var id in new[] { "", "中", "a:b", "a.b", new string('a', 65) })
        {
            Assert.Throws<ArgumentException>(() => Key(id));
            Assert.False(SourceClassifier.TryClassify("https://v.kuaishou.com/" + id, out _, out _));
        }
    }

    [Theory]
    [InlineData("login", "single", false)]
    [InlineData("scan", "single", true)]
    [InlineData("download", "single", true)]
    [InlineData("scan", "liked", false)]
    [InlineData("listFolders", "saved_folders", false)]
    public void CheckSystemBrowserOnlyForSupportedOperations(string operation, string kind, bool needed)
    {
        foreach (var mac in new[] { true, false })
        {
            var request = new WorkerRequest
            {
                Operation = operation, Source = new() { Platform = "kuaishou", Kind = kind },
                Items = [new() { Platform = "kuaishou", Selected = true, MediaResolved = false }]
            };
            var result = InstalledBrowser.Prepare(request, mac, _ => false);
            Assert.Equal(needed ? "browser_not_installed" : null, result?.ReasonCode);
            Assert.Null(InstalledBrowser.Prepare(request, mac, _ => true));
        }
    }

    [Fact]
    public void OnlyBoundedNavigationEvidenceSurvivesTheDiagnosticLog()
    {
        var row = new Dictionary<string, object>
        {
            ["ksStage"]="direct", ["ksStartMs"]=15300, ["ksWaitMs"]=4700, ["ksResponse"]=false,
            ["ksCommitted"]=false, ["ksRecheck"]=false,
        };
        static Dictionary<string, object>? Clean(Dictionary<string, object> input)
            => DiagnosticLog.Clean(System.Text.Json.JsonSerializer.SerializeToElement(input));
        var raw = new Dictionary<string, object>(row) { ["path"]="/user/synthetic", ["failure"]="private", ["url"]="fixture" };
        var clean = Clean(raw);
        Assert.NotNull(clean);
        Assert.Equal(row.Count, clean.Count);
        foreach (var field in row) Assert.Equal(field.Value, clean[field.Key]);
        foreach (var (key, value) in new (string,object)[] { ("ksStage","other"), ("ksResponse", true),
            ("ksStartMs",-1), ("ksWaitMs",100001), ("ksWaitMs","1"), ("ksCommitted",true),
            ("ksRecheck",1), ("ksRecheck",true), ("status",200) })
            Assert.Null(Clean(new(row){ [key]=value }));
        var recheck = Clean(new(row){ ["ksStage"]="recheck",["ksRecheck"]=true,
            ["ksResponse"]=true,["status"]=429,["ksCommitted"]=true });
        Assert.NotNull(recheck);
        Assert.Equal(429,recheck["status"]);
    }

    [Fact]
    public void KuaishouControlCountsSurviveDiskAndRejectMetadata()
    {
        var root = Directory.CreateTempSubdirectory("umh-ks-page-");
        try
        {
            var row = new Dictionary<string, object>
            {
                ["ksPage"]="ready", ["ksOwners"]=1, ["ksLinks"]=0, ["ksButtons"]=1,
                ["ksMenus"]=0, ["ksUnbound"]=0, ["ksChecks"]=10, ["ksElapsedMs"]=4900
            };
            static System.Text.Json.JsonElement Encode(Dictionary<string, object> data)
                => System.Text.Json.JsonSerializer.SerializeToElement(data);
            var log = new DiagnosticLog();
            log.Add(Encode(new(row){["path"]="/user/private",["url"]="sensitive",["failure"]="PRIVATE"}));
            Assert.True(log.Save(root.FullName, Guid.NewGuid().ToString("N")));
            var entry = Assert.Single(Assert.Single(DiagnosticLog.ReadRecent(Path.Combine(root.FullName,"private","diagnostics"))));
            Assert.Equal(row.Count,entry.Count);
            foreach(var field in row) Assert.Equal(field.Value,entry[field.Key]);
            foreach(var (key,value) in new (string,object)[] { ("ksPage","PRIVATE"),("ksMenus",-1),("ksOwners",201),
                ("ksChecks",11),("ksLinks",0.5),("ksUnbound",true),("ksButtons","1"),("ksElapsedMs",60001),("ksStage","short") })
                Assert.Null(DiagnosticLog.Clean(Encode(new(row){[key]=value})));
        }
        finally { root.Delete(true); }
    }

    [Fact]
    public void KuaishouViewIsAClosedRecordSeparateFromPermission()
    {
        var view=new Dictionary<string,object>
        {
            ["ksView"]="last", ["ksPlayers"]=2, ["ksLoaded"]=1, ["ksAreas"]=1, ["ksImages"]=0,
            ["ksShares"]=3, ["ksOwned"]=1, ["ksOther"]=1, ["ksPhoto"]=1, ["ksWork"]=0,
            ["ksCompact"]=0, ["ksVideo"]=0, ["ksItem"]=0, ["ksPermalinks"]=1,
            ["ksCanonical"]=true, ["ksText"]=true, ["ksHover"]=false
        };
        static Dictionary<string,object>? Clean(Dictionary<string,object> entry)
            => DiagnosticLog.Clean(System.Text.Json.JsonSerializer.SerializeToElement(entry));
        var clean=Clean(new(view){["path"]="/user/private",["failure"]="PRIVATE",["url"]="secret"});
        Assert.NotNull(clean);
        Assert.Equal(view.Count,clean.Count);
        foreach(var field in view) Assert.Equal(field.Value,clean[field.Key]);
        Assert.NotNull(Clean(new(view){["ksView"]="peak",["ksOther"]=3}));
        foreach(var (name,value) in new (string,object)[]{("ksView","PRIVATE"),("ksStage","short"),("ksPage","ready"),
            ("ksPlayers",-1),("ksLoaded",3),("ksOther",3),("ksImages",201),("ksText","true"),("ksCanonical",1),("ksHover","0")})
            Assert.Null(Clean(new(view){[name]=value}));
        view.Remove("ksShares");
        Assert.Null(Clean(view));
    }

    [Fact]
    public async Task KuaishouScanStopsKeepDistinctSafeReasonsWithoutLoginOrReceipts()
    {
        var root = Directory.CreateTempSubdirectory("umh-ks-stop-");
        try
        {
            using var repo = new HubRepository(Path.Combine(root.FullName, "hub.db"));
            repo.Initialize();
            var source = new SourceRequest { Platform = "kuaishou", Kind = "single", Url = "https://v.kuaishou.com/Synthetic_1" };
            var messages = new HashSet<string?>();
            foreach (var reason in new[]
            {
                "app_required", "auth_required", "save_permission_unknown",
                "ks_before_timeout", "ks_before_network",
                "ks_short_timeout", "ks_short_network",
                "ks_redirect_timeout", "ks_redirect_network",
                "ks_mobile_timeout", "ks_mobile_network",
                "ks_direct_timeout", "ks_direct_network", "ks_chain_timeout",
                "ks_confirm_direct", "ks_confirm_expired", "ks_manual_timeout", "ks_manual_network",
                "ks_recheck_timeout", "ks_recheck_network",
                "ks_button_only", "ks_menu_only", "ks_unbound_save",
                "ks_player_visible", "ks_share_visible",
                "ks_intercept_timeout", "ks_intercept_network"
            })
            {
                var job = repo.CreateJob(source, root.FullName);
                var runner = new FixtureRunner(async (request, emit, _) =>
                {
                    await emit(new() { RequestId = request.RequestId, Type = "needs_action", Code = reason });
                    await emit(new() { RequestId = request.RequestId, Type = "complete", Status = "needs_action",
                        ReasonCode = reason, Completeness = "partial" });
                });
                await using var hub = new HubCoordinator(repo, runner, new() { DataRoot = root.FullName, DownloadRoot = root.FullName });
                hub.Enable();
                await hub.Submit(job.Id, "scan");
                var result = repo.GetJob(job.Id)!;
                Assert.Equal("needs_action", result.Status);
                Assert.Equal(reason, result.ReasonCode);
                Assert.Equal(UserText.LoginAction(source, reason, false), result.Message);
                Assert.NotEqual(UserText.Error(null), result.Message);
                Assert.True(messages.Add(result.Message));
                Assert.Null(UserText.SafeCode(reason + "_Synthetic_1"));
                Assert.DoesNotContain("Synthetic_1", result.Message);
                Assert.DoesNotContain("://", result.Message);
                Assert.False(hub.AwaitingInput);
                Assert.Equal("scan", Assert.Single(runner.Requests).Operation);
                Assert.Empty(repo.ListItems(job.Id));
                Assert.Empty(repo.ListReceipts(job.Id));
            }
            Assert.Null(UserText.SafeCode("ks_unknown_timeout"));
            Assert.DoesNotContain("Synthetic_1", SanitizedReport.Create(repo));
        }
        finally { root.Delete(true); }
    }

    [Fact]
    public void TaskFolderIsDistinctAndKeepsOneSafeSegment()
    {
        var when = new DateTimeOffset(new DateTime(2026, 12, 12, 17, 30, 0, DateTimeKind.Local));
        var job = new HubJob { Source = new() { Platform = "kuaishou", Kind = "single" } };
        Assert.Equal("快手单条_测试_2026-12-12_1730",
            TaskFolders.Name(job, () => [new() { Author = "测/试." }], null, when));
    }

    [Fact]
    public async Task OnlyApprovedPreviewHostsAreReachedEvenOnRedirect()
    {
        var root = Directory.CreateTempSubdirectory("umh-ks-");
        try
        {
            var handler = new FixtureHttp(request => request.RequestUri!.AbsolutePath == "/redirect"
                ? new(HttpStatusCode.Redirect) { Headers = { Location = new("https://untrusted.test/a") } }
                : new(HttpStatusCode.OK) { Content = new ByteArrayContent(PreviewTests.Png) });
            await using var cache = new PreviewCache(root.FullName, handler);
            cache.Enable();
            foreach (var host in new[] { "www.kuaishou.com", "a.kwimgs.com", "b.yximgs.com", "c.kwaicdn.com" })
                Assert.NotNull(await cache.LoadAsync("kuaishou", $"https://{host}/a"));
            Assert.Null(await cache.LoadAsync("kuaishou", "https://a.kwimgs.com/redirect"));
            foreach (var url in new[] { "https://kwimgs.com/a", "https://a.kwimgs.com.evil.test/a",
                "https://v.m.chenzhongtech.com/fw/photo/Synthetic_1?photoId=Synthetic_1",
                "https://v.m.chenzhongtech.com/fw/photo/Synthetic_1",
                "https://a.www.kuaishou.com/a", "https://v.kuaishou.com/a", "https://x.kwimgs.com/a?private=1",
                "https://x.kwimgs.com/a#b", "http://x.kwimgs.com/a", "https://x.kwimgs.com:1234/a",
                "https://u@" + "x.kwimgs.com/a", "https://@x.kwimgs.com/a", "https://pbs.twimg.com/a",
                "data:image/png;base64," + Convert.ToBase64String(PreviewTests.Png) })
                Assert.Null(await cache.LoadAsync("kuaishou", url));
            Assert.Null(await cache.LoadAsync("x", "https://a.kwimgs.com/a"));
            Assert.Equal(5, handler.Calls);
        }
        finally { root.Delete(true); }
    }
}
