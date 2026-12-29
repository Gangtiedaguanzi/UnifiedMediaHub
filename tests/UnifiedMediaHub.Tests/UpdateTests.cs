using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using UnifiedMediaHub.Core.Updates;
using Xunit;
namespace UnifiedMediaHub.Tests;

// Updater checks. Everything here is offline: GitHub is replaced by a fake HTTP handler and the
// release scripts by a recorder; every release, zip and hash below is synthetic.
public sealed class UpdateTests : IDisposable
{
    readonly string root=Path.Combine(Path.GetTempPath(),"umh-update-"+Guid.NewGuid().ToString("N"));
    public UpdateTests()=>Directory.CreateDirectory(root);
    public void Dispose(){try{Directory.Delete(root,true);}catch(IOException){}}

    static ReleaseVersion V(string text)=>ReleaseVersion.TryParse(text,out var v)?v:throw new ArgumentException(text);

    [Theory]
    [InlineData("0.1.0-preview.9","0.1.0-preview.10")]
    [InlineData("0.1.0-preview.75","0.1.0-preview.76")]
    [InlineData("0.1.0-preview.99","0.1.0")]
    [InlineData("0.1.0","0.1.1-preview.1")]
    [InlineData("0.1.9","0.2.0")]
    [InlineData("0.9.0","0.10.0")]
    [InlineData("1.0.0-alpha","1.0.0-alpha.1")]
    [InlineData("1.0.0-1","1.0.0-alpha")]
    [InlineData("1.0.0-beta.2","1.0.0-beta.11")]
    public void VersionsCompareByNumberNotByText(string older,string newer)
    {
        Assert.True(V(older).CompareTo(V(newer))<0);
        Assert.True(V(newer).CompareTo(V(older))>0);
        Assert.Equal(0,V(newer).CompareTo(V(newer)));
    }

    [Theory]
    [InlineData("")]
    [InlineData("0.1")]
    [InlineData("v0.1.0")]
    [InlineData("0.1.0-preview.01")]
    [InlineData("0.1.0-")]
    [InlineData("0.1.0-preview..1")]
    [InlineData("0.1.0+build.5")]
    [InlineData("0.1.0-preview.75/../x")]
    [InlineData("0.1.0-preview.75\\x")]
    [InlineData("../0.1.0")]
    [InlineData("0.1.0 ")]
    [InlineData("01.1.0")]
    [InlineData("0.1.0-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")]
    public void VersionRejectsTextThatIsNotASafeReleaseName(string text)=>Assert.False(ReleaseVersion.TryParse(text,out _));

    [Fact]
    public void TagNeedsTheVPrefixAndSkipsEngineReleases()
    {
        Assert.True(ReleaseVersion.TryParseTag("v0.1.0-preview.75",out var v));Assert.Equal("0.1.0-preview.75",v!.Text);
        Assert.False(ReleaseVersion.TryParseTag("0.1.0-preview.75",out _));
        Assert.False(ReleaseVersion.TryParseTag("tdl-v0.20.4-umh.6",out _));
    }

    // The JSON shape mirrors GitHub's "list releases" answer; names, sizes and hashes are made up.
    static string Hash(char c)=>new(c,64);
    static string Asset(string name,long size=1234,string? digest=null,string? url=null)=>
        $$"""{"name":"{{name}}","size":{{size}},"state":"uploaded","content_type":"application/zip"{{(digest==null?"":$",\"digest\":\"{digest}\"")}},"browser_download_url":"{{url??"https://github.com/"+UpdateFeed.Repository+"/releases/download/x/"+name}}"}""";
    static string Release(string tag,bool draft=false,string body="",params string[] assets)=>
        $$"""{"tag_name":"{{tag}}","name":"统一媒体管理器 {{tag}}","draft":{{(draft?"true":"false")}},"prerelease":false,"body":{{System.Text.Json.JsonSerializer.Serialize(body)}},"assets":[{{string.Join(",",assets)}}]}""";
    static string Zip(string version)=>$"UnifiedMediaHub-{version}-win-x64.zip";

    [Fact]
    public void FeedPicksTheNewestInstallableAppRelease()
    {
        var notes="## 下载\n\n- 下载说明不要显示\n\n## 这一版的改动\n\n- **设置**里可以检查更新。\n- 修好了 [一个问题](https://example.com/x)。\n\n## 说明\n\n- 这里也不要";
        var json="["+string.Join(",",
            Release("tdl-v9.9.9-umh.1",assets:Asset("tdl-v9.9.9-umh.1-windows-amd64.exe",digest:"sha256:"+Hash('1'))),
            Release("v0.1.0-preview.90",draft:true,assets:Asset(Zip("0.1.0-preview.90"),digest:"sha256:"+Hash('2'))),
            Release("v0.1.0-preview.80",assets:Asset("source.zip",digest:"sha256:"+Hash('3'))),
            Release("v0.1.0-preview.79",assets:Asset(Zip("0.1.0-preview.78"),digest:"sha256:"+Hash('4'))),
            Release("v0.1.0-preview.77",body:notes,assets:[Asset("README.txt"),Asset(Zip("0.1.0-preview.77"),348090346,"sha256:"+Hash('A'),"https://evil.example/payload.zip")]),
            Release("v0.1.0-preview.76",assets:Asset(Zip("0.1.0-preview.76"),digest:"sha256:"+Hash('b'))))+"]";
        var check=UpdateFeed.Evaluate(json,V("0.1.0-preview.75"));
        var newer=Assert.IsType<UpdateRelease>(check.Newer);
        Assert.Equal("0.1.0-preview.77",newer.Version.Text);
        Assert.Equal(348090346,newer.Size);
        Assert.Equal(Hash('a'),newer.Sha256);
        Assert.True(newer.Installable);
        // The download address is built from the tag, never taken from the feed.
        Assert.Equal(new Uri($"https://github.com/{UpdateFeed.Repository}/releases/download/v0.1.0-preview.77/UnifiedMediaHub-0.1.0-preview.77-win-x64.zip"),newer.AssetUrl);
        Assert.Contains("设置里可以检查更新",newer.Notes);Assert.Contains("一个问题",newer.Notes);
        Assert.DoesNotContain("不要",newer.Notes);Assert.DoesNotContain("example.com",newer.Notes);
    }

    [Fact]
    public void FeedSaysUpToDateWhenNothingIsNewer()
    {
        var json="["+Release("v0.1.0-preview.77",assets:Asset(Zip("0.1.0-preview.77"),digest:"sha256:"+Hash('a')))+"]";
        Assert.Null(UpdateFeed.Evaluate(json,V("0.1.0-preview.77")).Newer);
        Assert.Null(UpdateFeed.Evaluate(json,V("0.1.0-preview.100")).Newer);
        Assert.Null(UpdateFeed.Evaluate(json,V("0.1.0")).Newer);
        Assert.Null(UpdateFeed.Evaluate("[]",V("0.1.0-preview.1")).Newer);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("sha256:xyz")]
    [InlineData("md5:0123456789abcdef0123456789abcdef")]
    [InlineData("sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")]
    public void ReleaseWithoutAUsableHashIsShownButNotInstallable(string? digest)
    {
        var json="["+Release("v0.1.0-preview.77",assets:Asset(Zip("0.1.0-preview.77"),digest:digest))+"]";
        var newer=Assert.IsType<UpdateRelease>(UpdateFeed.Evaluate(json,V("0.1.0-preview.75")).Newer);
        Assert.False(newer.Installable);Assert.Null(newer.Sha256);
    }

    [Theory]
    [InlineData("<html>rate limited</html>")]
    [InlineData("{\"message\":\"Not Found\"}")]
    public void FeedThatIsNotAReleaseListIsReported(string body)
        =>Assert.Equal("bad_feed",Assert.Throws<UpdateException>(()=>UpdateFeed.Evaluate(body,V("0.1.0-preview.75"))).Code);

    // ---- download ----
    sealed class FakeGitHub(Func<HttpRequestMessage,int,HttpResponseMessage> answer) : HttpMessageHandler
    {
        public int Calls;public readonly List<HttpRequestMessage> Requests=[];
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
        {Requests.Add(request);return Task.FromResult(answer(request,Calls++));}
    }
    // A body that hands out its first bytes and then drops the connection.
    sealed class BrokenStream(byte[] head) : Stream
    {
        int position;
        public override int Read(byte[] buffer,int offset,int count)
        {if(position>=head.Length)throw new IOException("connection reset");var n=Math.Min(count,head.Length-position);Array.Copy(head,position,buffer,offset,n);position+=n;return n;}
        public override bool CanRead=>true;public override bool CanSeek=>false;public override bool CanWrite=>false;public override long Length=>throw new NotSupportedException();
        public override long Position{get=>position;set=>throw new NotSupportedException();}
        public override void Flush(){}public override long Seek(long o,SeekOrigin s)=>throw new NotSupportedException();public override void SetLength(long v)=>throw new NotSupportedException();public override void Write(byte[] b,int o,int c)=>throw new NotSupportedException();
    }
    static byte[] Payload(int size=300_000){var bytes=new byte[size];new Random(7).NextBytes(bytes);return bytes;}
    static string Sha(byte[] bytes)=>Convert.ToHexStringLower(SHA256.HashData(bytes));
    static UpdateRelease Offer(byte[] payload,string version="0.1.0-preview.77",string? sha=null)
    {
        var json="["+Release("v"+version,assets:Asset(Zip(version),payload.Length,"sha256:"+(sha??Sha(payload))))+"]";
        return UpdateFeed.Evaluate(json,V("0.1.0-preview.75")).Newer!;
    }
    static HttpResponseMessage Full(byte[] payload)=>new(HttpStatusCode.OK){Content=new ByteArrayContent(payload)};

    [Fact]
    public async Task InterruptedDownloadKeepsWhatArrivedAndResumesFromThere()
    {
        var payload=Payload();var offer=Offer(payload);var folder=Path.Combine(root,"update-temp");
        var first=new FakeGitHub((_,_)=>new(HttpStatusCode.OK){Content=new StreamContent(new BrokenStream(payload[..120_000]))});
        using(var client=new UpdateClient(first))
            Assert.Equal("interrupted",(await Assert.ThrowsAsync<UpdateException>(()=>client.DownloadAsync(offer,folder,null,CancellationToken.None))).Code);
        var part=Assert.Single(Directory.GetFiles(folder));Assert.Equal(120_000,new FileInfo(part).Length);
        RangeHeaderValue? asked=null;
        var second=new FakeGitHub((request,_)=>
        {
            asked=request.Headers.Range;var from=asked!.Ranges.Single().From!.Value;
            var response=new HttpResponseMessage(HttpStatusCode.PartialContent){Content=new ByteArrayContent(payload[(int)from..])};
            response.Content.Headers.ContentRange=new(from,payload.Length-1,payload.Length);return response;
        });
        using(var client=new UpdateClient(second))
        {
            var file=await client.DownloadAsync(offer,folder,null,CancellationToken.None);
            Assert.Equal(120_000,asked!.Ranges.Single().From);
            Assert.Equal(payload,await File.ReadAllBytesAsync(file));
        }
    }

    [Fact]
    public async Task ServerThatIgnoresTheRangeStartsTheFileOver()
    {
        var payload=Payload();var offer=Offer(payload);var folder=Path.Combine(root,"update-temp");Directory.CreateDirectory(folder);
        var stale=Path.Combine(folder,UpdateClient.PartName(offer));await File.WriteAllBytesAsync(stale,Encoding.ASCII.GetBytes("garbage from an earlier try"));
        using var client=new UpdateClient(new FakeGitHub((_,_)=>Full(payload)));
        var file=await client.DownloadAsync(offer,folder,null,CancellationToken.None);
        Assert.Equal(payload,await File.ReadAllBytesAsync(file));
    }

    [Fact]
    public async Task RateLimitIsReportedWithTheTimeToTryAgain()
    {
        var reset=DateTimeOffset.UtcNow.AddMinutes(37);
        var github=new FakeGitHub((_,_)=>{var r=new HttpResponseMessage(HttpStatusCode.Forbidden){Content=new StringContent("{\"message\":\"API rate limit exceeded\"}")};r.Headers.Add("x-ratelimit-remaining","0");r.Headers.Add("x-ratelimit-reset",reset.ToUnixTimeSeconds().ToString());return r;});
        using var client=new UpdateClient(github);
        var error=await Assert.ThrowsAsync<UpdateException>(()=>client.CheckAsync(V("0.1.0-preview.75"),CancellationToken.None));
        Assert.Equal("rate_limited",error.Code);Assert.Equal(reset.ToUnixTimeSeconds(),error.RetryAt!.Value.ToUnixTimeSeconds());
    }

    [Fact]
    public async Task NoNetworkIsReportedAsOffline()
    {
        using var client=new UpdateClient(new FakeGitHub((_,_)=>throw new HttpRequestException("No such host is known.")));
        Assert.Equal("offline",(await Assert.ThrowsAsync<UpdateException>(()=>client.CheckAsync(V("0.1.0-preview.75"),CancellationToken.None))).Code);
    }

    [Fact]
    public async Task CheckSendsNoCredentialsAndOnlyAsksGitHub()
    {
        var github=new FakeGitHub((_,_)=>new(HttpStatusCode.OK){Content=new StringContent("[]")});
        using var client=new UpdateClient(github);
        await client.CheckAsync(V("0.1.0-preview.75"),CancellationToken.None);
        var request=Assert.Single(github.Requests);
        Assert.Equal("api.github.com",request.RequestUri!.Host);Assert.Equal(Uri.UriSchemeHttps,request.RequestUri.Scheme);
        Assert.Null(request.Headers.Authorization);Assert.False(request.Headers.Contains("Cookie"));
    }

    // ---- hash ----
    [Fact]
    public async Task HashMismatchDeletesTheDownload()
    {
        var file=Path.Combine(root,"pkg.zip");await File.WriteAllBytesAsync(file,Payload(1000));
        Assert.Equal("hash_mismatch",(await Assert.ThrowsAsync<UpdateException>(()=>UpdatePackage.VerifySha256Async(file,Hash('0'),CancellationToken.None))).Code);
        Assert.False(File.Exists(file));
    }

    [Fact]
    public async Task MatchingHashKeepsTheDownloadWhateverTheLetterCase()
    {
        var bytes=Payload(1000);var file=Path.Combine(root,"pkg.zip");await File.WriteAllBytesAsync(file,bytes);
        await UpdatePackage.VerifySha256Async(file,Sha(bytes).ToUpperInvariant(),CancellationToken.None);
        Assert.True(File.Exists(file));
    }

    // ---- unpacking ----
    const string Ver="0.1.0-preview.77";
    static readonly string[] Required=["release-manifest.json","UnifiedMediaHub.exe","maintenance/verify.ps1","maintenance/activate.ps1"];
    string MakeZip(params (string Name,string Text)[] entries)
    {
        var path=Path.Combine(root,Guid.NewGuid().ToString("N")+".zip");
        using var archive=ZipFile.Open(path,ZipArchiveMode.Create);
        foreach(var (name,text) in entries){var entry=archive.CreateEntry(name);if(!name.EndsWith('/')){using var w=new StreamWriter(entry.Open());w.Write(text);}}
        return path;
    }
    string GoodZip(params (string,string)[] extra)=>MakeZip([..Required.Select(r=>($"releases/{Ver}/{r}","synthetic "+r)),($"releases/{Ver}/sub/a.txt","a"),($"releases/{Ver}/empty/",""),("双击启动.cmd","launcher"),("CURRENT.txt",Ver),("data/settings.json","{}"),..extra]);
    string Releases(){var r=Path.Combine(root,"install","releases");Directory.CreateDirectory(r);return r;}

    [Fact]
    public void UnpacksOnlyTheReleaseFolderAsANewFolder()
    {
        var releases=Releases();
        var final=UpdatePackage.ExtractRelease(GoodZip(),V(Ver),releases);
        Assert.Equal(Path.Combine(releases,Ver),final);
        var files=Directory.GetFiles(final,"*",SearchOption.AllDirectories).Select(f=>Path.GetRelativePath(final,f).Replace('\\','/')).Order().ToArray();
        Assert.Equal(Required.Append("sub/a.txt").Order().ToArray(),files);
        Assert.True(Directory.Exists(Path.Combine(final,"empty")));
        Assert.Equal(new[]{final},Directory.GetDirectories(releases));             // no staging folder left
        Assert.False(Directory.Exists(Path.Combine(root,"install","data")));  // data is never written
        Assert.False(File.Exists(Path.Combine(root,"install","双击启动.cmd")));
    }

    [Theory]
    [InlineData("releases/"+Ver+"/../../evil.txt")]
    [InlineData("releases/"+Ver+"/..\\..\\evil.txt")]
    [InlineData("releases/"+Ver+"/sub/../../../evil.txt")]
    [InlineData("../evil.txt")]
    [InlineData("releases/../evil.txt")]
    [InlineData("/evil.txt")]
    [InlineData("C:/evil.txt")]
    [InlineData("releases/"+Ver+"/C:/evil.txt")]
    [InlineData("releases/"+Ver+"/sub/./evil.txt")]
    [InlineData("releases/"+Ver+"/evil.txt ")]
    [InlineData("releases/"+Ver+"/evil.txt:hidden")]
    [InlineData("releases/"+Ver+"//evil.txt")]
    public void RefusesAnyPathThatCouldLeaveTheReleaseFolder(string bad)
    {
        var releases=Releases();
        var error=Assert.Throws<UpdateException>(()=>UpdatePackage.ExtractRelease(GoodZip((bad,"pwned")),V(Ver),releases));
        Assert.Equal("bad_package",error.Code);
        Assert.Empty(Directory.GetFileSystemEntries(releases));
        Assert.Empty(Directory.GetFiles(root,"evil.txt*",SearchOption.AllDirectories));
        Assert.Empty(Directory.GetFiles(Path.GetDirectoryName(root)!,"evil.txt*",SearchOption.TopDirectoryOnly));
    }

    [Fact]
    public void NeverWritesIntoAnExistingReleaseFolder()
    {
        var releases=Releases();var existing=Path.Combine(releases,Ver);Directory.CreateDirectory(existing);
        var marker=Path.Combine(existing,"UnifiedMediaHub.exe");File.WriteAllText(marker,"the installed one");
        Assert.Equal("exists",Assert.Throws<UpdateException>(()=>UpdatePackage.ExtractRelease(GoodZip(),V(Ver),releases)).Code);
        Assert.Equal("the installed one",File.ReadAllText(marker));
        Assert.Equal(new[]{marker},Directory.GetFiles(existing,"*",SearchOption.AllDirectories));
        Assert.Equal(new[]{existing},Directory.GetDirectories(releases));
    }

    [Fact]
    public void RefusesAPackageWithoutTheMaintenanceScripts()
    {
        var releases=Releases();
        var zip=MakeZip([..Required.Where(r=>r!="maintenance/activate.ps1").Select(r=>($"releases/{Ver}/{r}","x"))]);
        Assert.Equal("bad_package",Assert.Throws<UpdateException>(()=>UpdatePackage.ExtractRelease(zip,V(Ver),releases)).Code);
        Assert.Empty(Directory.GetFileSystemEntries(releases));
    }

    [Fact]
    public void RefusesTwoEntriesThatAreTheSameFileOnWindows()
    {
        var releases=Releases();
        Assert.Equal("bad_package",Assert.Throws<UpdateException>(()=>UpdatePackage.ExtractRelease(GoodZip(($"releases/{Ver}/SUB/A.txt","b")),V(Ver),releases)).Code);
        Assert.Empty(Directory.GetFileSystemEntries(releases));
    }

    [Fact]
    public void RefusesAPackageForAnotherVersion()
    {
        var releases=Releases();
        Assert.Equal("bad_package",Assert.Throws<UpdateException>(()=>UpdatePackage.ExtractRelease(GoodZip(),V("0.1.0-preview.78"),releases)).Code);
        Assert.Empty(Directory.GetFileSystemEntries(releases));
    }

    // ---- the whole install ----
    sealed class Scripts : IReleaseScripts
    {
        public readonly List<string> Calls=[];public string? FailVerify;
        public Task VerifyAsync(string release,CancellationToken ct){Calls.Add("verify "+release);return FailVerify==null?Task.CompletedTask:Task.FromException(new UpdateException(FailVerify));}
        public Task ActivateAsync(string release,string installRoot,string version,CancellationToken ct){Calls.Add($"activate {version} {installRoot}");return Task.CompletedTask;}
    }
    (InstallLayout Layout,string Install) Layout(string current="0.1.0-preview.75")
    {
        var install=Path.Combine(root,"install");var app=Path.Combine(install,"releases",current);Directory.CreateDirectory(app);
        var layout=InstallLayout.Resolve(app,current,Path.Combine(install,"data"),out var problem);
        Assert.Null(problem);return (layout!,install);
    }
    byte[] ZipBytes(string version=Ver)=>File.ReadAllBytes(MakeZip([..Required.Select(r=>($"releases/{version}/{r}","synthetic "+r)),("CURRENT.txt",version)]));

    [Fact]
    public async Task InstallDownloadsChecksUnpacksVerifiesThenSwitches()
    {
        var (layout,install)=Layout();var zip=ZipBytes();var scripts=new Scripts();
        using var client=new UpdateClient(new FakeGitHub((_,_)=>Full(zip)));
        var final=await new UpdateInstaller(client,scripts,layout,()=>false).InstallAsync(Offer(zip),null,CancellationToken.None);
        Assert.Equal(Path.Combine(install,"releases",Ver),final);
        Assert.Equal(new[]{"verify "+final,$"activate {Ver} {install}"},scripts.Calls);
        Assert.False(Directory.Exists(layout.TempDir));
        Assert.False(Directory.Exists(Path.Combine(install,"data")));
    }

    [Fact]
    public async Task InstallRefusesToStartWhileScansOrDownloadsRun()
    {
        var (layout,_)=Layout();var github=new FakeGitHub((_,_)=>Full(ZipBytes()));var scripts=new Scripts();
        using var client=new UpdateClient(github);
        var error=await Assert.ThrowsAsync<UpdateException>(()=>new UpdateInstaller(client,scripts,layout,()=>true).InstallAsync(Offer(ZipBytes()),null,CancellationToken.None));
        Assert.Equal("busy",error.Code);Assert.Equal(0,github.Calls);Assert.Empty(scripts.Calls);
    }

    [Fact]
    public async Task InstallDoesNotSwitchVersionsUnderATaskThatStartedMeanwhile()
    {
        var (layout,install)=Layout();var zip=ZipBytes();var scripts=new Scripts();var checks=0;
        using var client=new UpdateClient(new FakeGitHub((_,_)=>Full(zip)));
        var error=await Assert.ThrowsAsync<UpdateException>(()=>new UpdateInstaller(client,scripts,layout,()=>checks++>0).InstallAsync(Offer(zip),null,CancellationToken.None));
        Assert.Equal("busy_installed",error.Code);
        Assert.True(Directory.Exists(Path.Combine(install,"releases",Ver)));
        Assert.DoesNotContain(scripts.Calls,c=>c.StartsWith("activate"));
    }

    [Fact]
    public async Task InstallChecksFreeSpaceBeforeDownloading()
    {
        var (layout,_)=Layout();var zip=ZipBytes();var github=new FakeGitHub((_,_)=>Full(zip));
        using var client=new UpdateClient(github);
        var error=await Assert.ThrowsAsync<UpdateException>(()=>new UpdateInstaller(client,new Scripts(),layout,()=>false,_=>1024).InstallAsync(Offer(zip),null,CancellationToken.None));
        Assert.Equal("disk_full",error.Code);Assert.True(error.NeededBytes>zip.Length);Assert.Equal(0,github.Calls);
    }

    [Fact]
    public async Task InstallWithAWrongHashLeavesNothingBehind()
    {
        var (layout,install)=Layout();var zip=ZipBytes();var scripts=new Scripts();
        using var client=new UpdateClient(new FakeGitHub((_,_)=>Full(zip)));
        var error=await Assert.ThrowsAsync<UpdateException>(()=>new UpdateInstaller(client,scripts,layout,()=>false).InstallAsync(Offer(zip,sha:Hash('c')),null,CancellationToken.None));
        Assert.Equal("hash_mismatch",error.Code);
        Assert.Empty(Directory.Exists(layout.TempDir)?Directory.GetFiles(layout.TempDir):Array.Empty<string>());
        Assert.False(Directory.Exists(Path.Combine(install,"releases",Ver)));Assert.Empty(scripts.Calls);
    }

    [Fact]
    public async Task ANewFolderThatFailsVerificationIsRemovedAndNotSwitchedTo()
    {
        var (layout,install)=Layout();var zip=ZipBytes();var scripts=new Scripts{FailVerify="verify_failed"};
        using var client=new UpdateClient(new FakeGitHub((_,_)=>Full(zip)));
        Assert.Equal("verify_failed",(await Assert.ThrowsAsync<UpdateException>(()=>new UpdateInstaller(client,scripts,layout,()=>false).InstallAsync(Offer(zip),null,CancellationToken.None))).Code);
        Assert.False(Directory.Exists(Path.Combine(install,"releases",Ver)));
        Assert.DoesNotContain(scripts.Calls,c=>c.StartsWith("activate"));
        Assert.True(Directory.Exists(Path.Combine(install,"releases","0.1.0-preview.75")));
    }

    [Fact]
    public async Task AnAlreadyUnpackedVersionIsCheckedAndSwitchedWithoutDownloading()
    {
        var (layout,install)=Layout();var existing=Path.Combine(install,"releases",Ver);Directory.CreateDirectory(existing);
        var github=new FakeGitHub((_,_)=>Full(ZipBytes()));var scripts=new Scripts();
        using var client=new UpdateClient(github);
        await new UpdateInstaller(client,scripts,layout,()=>false).InstallAsync(Offer(ZipBytes()),null,CancellationToken.None);
        Assert.Equal(0,github.Calls);Assert.Equal(new[]{"verify "+existing,$"activate {Ver} {install}"},scripts.Calls);
    }

    [Fact]
    public async Task AnAlreadyUnpackedVersionThatFailsVerificationIsLeftAsItWas()
    {
        var (layout,install)=Layout();var existing=Path.Combine(install,"releases",Ver);Directory.CreateDirectory(existing);File.WriteAllText(Path.Combine(existing,"keep.txt"),"keep");
        var scripts=new Scripts{FailVerify="verify_failed"};
        using var client=new UpdateClient(new FakeGitHub((_,_)=>Full(ZipBytes())));
        Assert.Equal("exists_broken",(await Assert.ThrowsAsync<UpdateException>(()=>new UpdateInstaller(client,scripts,layout,()=>false).InstallAsync(Offer(ZipBytes()),null,CancellationToken.None))).Code);
        Assert.Equal("keep",File.ReadAllText(Path.Combine(existing,"keep.txt")));
    }

    // ---- where the program lives ----
    [Fact]
    public void OnlyTheStandardInstallLayoutCanUpdateItself()
    {
        var install=Path.Combine(root,"install");var app=Path.Combine(install,"releases","0.1.0-preview.75")+Path.DirectorySeparatorChar;var data=Path.Combine(install,"data");
        var layout=InstallLayout.Resolve(app,"0.1.0-preview.75",data,out var problem);
        Assert.Null(problem);Assert.Equal(install,layout!.InstallRoot);Assert.Equal("0.1.0-preview.75",layout.Current.Text);
        Assert.Null(InstallLayout.Resolve(app,"开发版本（未打包）",data,out problem));Assert.Equal("dev",problem);
        Assert.Null(InstallLayout.Resolve(Path.Combine(root,"artifacts","current-app"),"0.1.0-preview.75",data,out problem));Assert.Equal("layout",problem);
        Assert.Null(InstallLayout.Resolve(app,"0.1.0-preview.74",data,out problem));Assert.Equal("layout",problem);
        Assert.Null(InstallLayout.Resolve(app,"0.1.0-preview.75",Path.Combine(root,"elsewhere","data"),out problem));Assert.Equal("data",problem);
    }
}
