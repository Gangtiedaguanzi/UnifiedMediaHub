using System.Diagnostics;
using UnifiedMediaHub.Core.Runtime;
namespace UnifiedMediaHub.Core.Updates;

// Where an installed copy lives: <install>\releases\<version>\UnifiedMediaHub.exe with data in <install>\data.
// Other layouts (a development build, data kept elsewhere) are updated by hand.
public sealed record InstallLayout(string InstallRoot,ReleaseVersion Current)
{
    public string ReleasesDir=>Path.Combine(InstallRoot,"releases");
    public string TempDir=>Path.Combine(InstallRoot,"update-temp");
    public string Shortcut=>Path.Combine(InstallRoot,"统一媒体管理器.lnk");

    // problem: "dev" (not a packaged release), "layout" (not under releases\<version>) or "data" (data root elsewhere).
    public static InstallLayout? Resolve(string appBase,string? releaseId,string dataRoot,out string? problem)
    {
        problem=null;
        if(!ReleaseVersion.TryParse(releaseId,out var current)){problem="dev";return null;}
        var app=new DirectoryInfo(Path.TrimEndingDirectorySeparator(Path.GetFullPath(appBase)));
        if(!string.Equals(app.Name,current.Text,StringComparison.OrdinalIgnoreCase)||app.Parent is not {Name:var releases,Parent:{} install}||!releases.Equals("releases",StringComparison.OrdinalIgnoreCase)){problem="layout";return null;}
        var expectedData=Path.Combine(install.FullName,"data");
        if(!string.Equals(Path.TrimEndingDirectorySeparator(Path.GetFullPath(dataRoot)),expectedData,StringComparison.OrdinalIgnoreCase)){problem="data";return null;}
        return new(install.FullName,current);
    }
}

// The release's own maintenance scripts: verify.ps1 checks every file against release-manifest.json,
// activate.ps1 switches the shortcut and CURRENT.txt (and keeps backups so an older version can be switched back to).
public interface IReleaseScripts
{
    Task VerifyAsync(string release,CancellationToken ct);
    Task ActivateAsync(string release,string installRoot,string version,CancellationToken ct);
}

public sealed class UpdateInstaller(UpdateClient client,IReleaseScripts scripts,InstallLayout layout,Func<bool> busy,Func<string,long>? freeBytes=null)
{
    // Room kept free after the update so the disk is not filled to the last byte.
    const long Spare=256L*1024*1024;
    readonly Func<string,long> free=freeBytes??(path=>new DriveInfo(Path.GetPathRoot(Path.GetFullPath(path))!).AvailableFreeSpace);

    // Downloads, checks and unpacks the release into a new folder, verifies it, then switches to it.
    // Data, settings and the running version's folder are never written.
    public async Task<string> InstallAsync(UpdateRelease release,IProgress<UpdateProgress>? progress,CancellationToken ct)
    {
        if(busy())throw new UpdateException("busy");
        if(release.Version.CompareTo(layout.Current)<=0)throw new UpdateException("not_newer");
        if(release.Sha256 is not {} sha)throw new UpdateException("no_checksum");
        UpdatePackage.RejectLinks(layout.InstallRoot);
        var final=Path.Combine(layout.ReleasesDir,release.Version.Text);
        var unpackedNow=false;
        if(!Directory.Exists(final))
        {
            // Before downloading: the zip plus roughly twice its size once unpacked.
            var partial=File.Exists(Path.Combine(layout.TempDir,UpdateClient.PartName(release)))?new FileInfo(Path.Combine(layout.TempDir,UpdateClient.PartName(release))).Length:0;
            Need(release.Size-partial+release.Size*2+Spare);
            var zip=await client.DownloadAsync(release,layout.TempDir,progress,ct).ConfigureAwait(false);
            progress?.Report(new("hash",0,0));
            await UpdatePackage.VerifySha256Async(zip,sha,ct).ConfigureAwait(false);
            long bytes;
            try{bytes=UpdatePackage.ReleaseBytes(zip,release.Version);}
            catch(UpdateException){File.Delete(zip);throw;}
            Need(bytes+Spare);
            progress?.Report(new("extract",0,0));
            final=UpdatePackage.ExtractRelease(zip,release.Version,layout.ReleasesDir,ct);
            unpackedNow=true;
            UpdatePackage.DeleteTree(layout.TempDir);
        }
        progress?.Report(new("verify",0,0));
        try{await scripts.VerifyAsync(final,ct).ConfigureAwait(false);}
        catch(UpdateException e)when(e.Code=="verify_failed")
        {
            // A folder this run created is removed again; one that was already there is left as it was.
            if(unpackedNow){UpdatePackage.DeleteTree(final);throw;}
            throw new UpdateException("exists_broken",inner:e);
        }
        // Switching changes what the shortcut opens next time; do not do it while a scan or download runs.
        if(busy())throw new UpdateException("busy_installed");
        progress?.Report(new("activate",0,0));
        await scripts.ActivateAsync(final,layout.InstallRoot,release.Version.Text,CancellationToken.None).ConfigureAwait(false);
        return final;
    }
    void Need(long bytes)
    {
        long available;
        try{available=free(layout.InstallRoot);}catch(IOException){return;}
        if(available<bytes)throw new UpdateException("disk_full",neededBytes:bytes-available);
    }
}

// Runs a release's maintenance script with Windows PowerShell 5.1 (part of every Windows 10/11),
// inside a Job so nothing it starts outlives it.
public sealed class PowerShellReleaseScripts : IReleaseScripts
{
    static readonly TimeSpan Limit=TimeSpan.FromMinutes(10);
    static string Shell=>Path.Combine(Environment.SystemDirectory,"WindowsPowerShell","v1.0","powershell.exe");
    public Task VerifyAsync(string release,CancellationToken ct)
        =>RunAsync("verify_failed",Path.Combine(release,"maintenance","verify.ps1"),["-ReleaseRoot",release],ct);
    public Task ActivateAsync(string release,string installRoot,string version,CancellationToken ct)
        =>RunAsync("activate_failed",Path.Combine(release,"maintenance","activate.ps1"),["-Version",version,"-InstallRoot",installRoot],ct);

    static async Task RunAsync(string failure,string script,string[] args,CancellationToken ct)
    {
        if(!File.Exists(script))throw new UpdateException(failure);
        var info=new ProcessStartInfo(Shell){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,WorkingDirectory=Path.GetDirectoryName(script)!};
        foreach(var arg in new[]{"-NoLogo","-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File",script}.Concat(args))info.ArgumentList.Add(arg);
        using var job=new WorkerJob();
        using var process=Process.Start(info)??throw new UpdateException(failure);
        try{job.Assign(process);}
        catch{process.Kill(true);throw new UpdateException(failure);}
        // Output only holds paths and file counts; it is drained so the script cannot block, not kept.
        var drain=Task.WhenAll(process.StandardOutput.ReadToEndAsync(CancellationToken.None),process.StandardError.ReadToEndAsync(CancellationToken.None));
        using var limit=CancellationTokenSource.CreateLinkedTokenSource(ct);limit.CancelAfter(Limit);
        try{await process.WaitForExitAsync(limit.Token).ConfigureAwait(false);}
        catch(OperationCanceledException){job.Terminate();if(ct.IsCancellationRequested)throw;throw new UpdateException(failure);}
        await drain.ConfigureAwait(false);
        if(process.ExitCode!=0)throw new UpdateException(failure);
    }
}
