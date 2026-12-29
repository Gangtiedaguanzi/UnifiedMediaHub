using System.Net;
using System.Net.Http.Headers;
using System.Text;
namespace UnifiedMediaHub.Core.Updates;

public readonly record struct UpdateProgress(string Stage,long Done,long Total);

// Code is one of: offline, rate_limited, server_error, not_found, bad_feed, no_checksum, interrupted,
// hash_mismatch, bad_package, disk_full, no_access, exists, exists_broken, busy, busy_installed,
// not_newer, verify_failed, activate_failed, install_failed. UpdateText turns it into a sentence.
public sealed class UpdateException(string code,DateTimeOffset? retryAt=null,long neededBytes=0,Exception? inner=null) : Exception("update: "+code,inner)
{
    public string Code {get;}=code;
    public DateTimeOffset? RetryAt {get;}=retryAt;
    public long NeededBytes {get;}=neededBytes;
}

// The only network code of the updater. It runs when the user clicks, sends no account data or cookies,
// and talks to GitHub over HTTPS (the system proxy, if any, is used as for any other program).
public sealed class UpdateClient : IDisposable
{
    public static readonly TimeSpan CheckTimeout=TimeSpan.FromSeconds(20);
    public static readonly TimeSpan StallTimeout=TimeSpan.FromSeconds(60);
    const int MaxFeedBytes=4*1024*1024;
    const long ReportEvery=1024*1024;
    readonly HttpClient http;

    public UpdateClient(HttpMessageHandler? handler=null)
    {
        http=handler==null
            ?new HttpClient(new SocketsHttpHandler{AllowAutoRedirect=true,MaxAutomaticRedirections=5,ConnectTimeout=TimeSpan.FromSeconds(15),UseCookies=false})
            :new HttpClient(handler,disposeHandler:false);
        http.Timeout=Timeout.InfiniteTimeSpan;
        http.DefaultRequestHeaders.UserAgent.ParseAdd("UnifiedMediaHub-Updater");
    }
    public void Dispose()=>http.Dispose();

    public async Task<UpdateCheck> CheckAsync(ReleaseVersion current,CancellationToken ct)
    {
        using var limit=CancellationTokenSource.CreateLinkedTokenSource(ct);limit.CancelAfter(CheckTimeout);
        using var request=new HttpRequestMessage(HttpMethod.Get,UpdateFeed.ReleasesApi);
        request.Headers.Accept.ParseAdd("application/vnd.github+json");
        request.Headers.Add("X-GitHub-Api-Version","2022-11-28");
        try
        {
            using var response=await http.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,limit.Token).ConfigureAwait(false);
            ThrowForStatus(response);
            await using var body=await response.Content.ReadAsStreamAsync(limit.Token).ConfigureAwait(false);
            using var copy=new MemoryStream();var buffer=new byte[81920];int read;
            while((read=await body.ReadAsync(buffer,limit.Token).ConfigureAwait(false))>0)
            {
                if(copy.Length+read>MaxFeedBytes)throw new UpdateException("bad_feed");
                copy.Write(buffer,0,read);
            }
            return UpdateFeed.Evaluate(Encoding.UTF8.GetString(copy.GetBuffer(),0,(int)copy.Length),current);
        }
        catch(OperationCanceledException e)when(!ct.IsCancellationRequested){throw new UpdateException("offline",inner:e);}
        catch(Exception e)when(e is HttpRequestException or IOException){throw new UpdateException("offline",inner:e);}
    }

    // Name of the partly downloaded file. It carries the expected hash, so a part of another build is never continued.
    public static string PartName(UpdateRelease release)=>$"{release.AssetName}.{release.Sha256?[..16]}.part";

    // Downloads the zip into folder and returns its path. An interrupted download keeps what arrived;
    // the next call asks GitHub for the rest. The caller checks the hash.
    public async Task<string> DownloadAsync(UpdateRelease release,string folder,IProgress<UpdateProgress>? progress,CancellationToken ct)
    {
        if(release.Sha256==null)throw new UpdateException("no_checksum");
        Directory.CreateDirectory(folder);
        var part=Path.Combine(folder,PartName(release));
        for(var attempt=0;attempt<2;attempt++)
        {
            var have=File.Exists(part)?new FileInfo(part).Length:0;
            if(have>release.Size){File.Delete(part);have=0;}
            if(have==release.Size)return part;
            using var request=new HttpRequestMessage(HttpMethod.Get,release.AssetUrl);
            request.Headers.Accept.ParseAdd("application/octet-stream");
            if(have>0)request.Headers.Range=new RangeHeaderValue(have,null);
            using var stall=CancellationTokenSource.CreateLinkedTokenSource(ct);stall.CancelAfter(StallTimeout);
            HttpResponseMessage response;
            try{response=await http.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,stall.Token).ConfigureAwait(false);}
            catch(OperationCanceledException e)when(!ct.IsCancellationRequested){throw new UpdateException(have>0?"interrupted":"offline",inner:e);}
            catch(HttpRequestException e){throw new UpdateException(have>0?"interrupted":"offline",inner:e);}
            using(response)
            {
                if(response.StatusCode==HttpStatusCode.RequestedRangeNotSatisfiable){File.Delete(part);continue;}
                ThrowForStatus(response);
                var append=false;
                if(have>0&&response.StatusCode==HttpStatusCode.PartialContent)
                {
                    // Continue only when GitHub sends exactly the missing tail of this same file.
                    var range=response.Content.Headers.ContentRange;
                    if(range?.From!=have||range.Length!=release.Size){File.Delete(part);continue;}
                    append=true;
                }
                else if(response.StatusCode!=HttpStatusCode.OK)throw new UpdateException("server_error");
                await CopyAsync(response,part,append?have:0,release.Size,progress,stall,ct).ConfigureAwait(false);
            }
            if(new FileInfo(part).Length==release.Size)return part;
            throw new UpdateException("interrupted");
        }
        throw new UpdateException("interrupted");
    }

    static async Task CopyAsync(HttpResponseMessage response,string part,long start,long size,IProgress<UpdateProgress>? progress,CancellationTokenSource stall,CancellationToken ct)
    {
        try
        {
            await using var source=await response.Content.ReadAsStreamAsync(stall.Token).ConfigureAwait(false);
            await using var target=new FileStream(part,start>0?FileMode.Append:FileMode.Create,FileAccess.Write,FileShare.None,1<<16,FileOptions.Asynchronous);
            var buffer=new byte[1<<16];var done=start;var reported=start;
            progress?.Report(new("download",done,size));
            while(true)
            {
                stall.CancelAfter(StallTimeout);
                var read=await source.ReadAsync(buffer,stall.Token).ConfigureAwait(false);
                if(read==0)break;
                if(done+read>size){await target.DisposeAsync().ConfigureAwait(false);File.Delete(part);throw new UpdateException("bad_package");}
                await target.WriteAsync(buffer.AsMemory(0,read),ct).ConfigureAwait(false);
                done+=read;
                if(done-reported>=ReportEvery||done==size){reported=done;progress?.Report(new("download",done,size));}
            }
        }
        catch(OperationCanceledException e)when(!ct.IsCancellationRequested){throw new UpdateException("interrupted",inner:e);}
        catch(IOException e)when(StorageFailure.IsFull(e)){TryDelete(part);throw new UpdateException("disk_full",inner:e);}
        catch(Exception e)when(e is IOException or HttpRequestException){throw new UpdateException("interrupted",inner:e);}
    }

    static void ThrowForStatus(HttpResponseMessage response)
    {
        if(response.IsSuccessStatusCode)return;
        var status=(int)response.StatusCode;
        // GitHub answers 403 (or 429) when the hourly limit for unsigned requests is used up.
        if(status==429||status==403&&(Header(response,"x-ratelimit-remaining")=="0"||response.Headers.RetryAfter!=null))
            throw new UpdateException("rate_limited",RetryAt(response));
        throw new UpdateException(status==404?"not_found":"server_error");
    }
    static DateTimeOffset? RetryAt(HttpResponseMessage response)
    {
        if(long.TryParse(Header(response,"x-ratelimit-reset"),out var epoch)&&epoch>0&&epoch<253402300799)return DateTimeOffset.FromUnixTimeSeconds(epoch);
        if(response.Headers.RetryAfter?.Delta is {} delay)return DateTimeOffset.UtcNow+delay;
        return response.Headers.RetryAfter?.Date;
    }
    static string? Header(HttpResponseMessage response,string name)=>response.Headers.TryGetValues(name,out var values)?values.FirstOrDefault():null;
    static void TryDelete(string path){try{File.Delete(path);}catch(IOException){}catch(UnauthorizedAccessException){}}
}
