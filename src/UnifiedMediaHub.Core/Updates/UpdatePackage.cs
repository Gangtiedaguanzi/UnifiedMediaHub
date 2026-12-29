using System.IO.Compression;
using System.Security.Cryptography;
namespace UnifiedMediaHub.Core.Updates;

// Checks and unpacks a downloaded portable zip. Only releases/<version>/ is taken out of it, and only into
// a folder that does not exist yet; everything else in the zip (launcher, readme) is left alone.
public static class UpdatePackage
{
    const int MaxEntries=20000;
    const long MaxReleaseBytes=8L*1024*1024*1024;
    static readonly string[] Required=["release-manifest.json","UnifiedMediaHub.exe","maintenance/verify.ps1","maintenance/activate.ps1"];

    public static async Task VerifySha256Async(string file,string expected,CancellationToken ct)
    {
        string actual;
        await using(var stream=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.Read,1<<16,FileOptions.Asynchronous|FileOptions.SequentialScan))
            actual=Convert.ToHexStringLower(await SHA256.HashDataAsync(stream,ct).ConfigureAwait(false));
        if(!string.Equals(actual,expected,StringComparison.OrdinalIgnoreCase))
        {
            File.Delete(file);
            throw new UpdateException("hash_mismatch");
        }
    }

    // Bytes the release folder will take once unpacked. Also refuses a zip with unsafe paths.
    public static long ReleaseBytes(string zip,ReleaseVersion version)
    {
        using var archive=Open(zip);
        return Plan(archive,version).Sum(p=>p.Entry.Length);
    }

    public static string ExtractRelease(string zip,ReleaseVersion version,string releasesDir,CancellationToken ct=default)
    {
        var root=Path.GetFullPath(releasesDir);
        RejectLinks(root);
        var final=Path.Combine(root,version.Text);
        if(Directory.Exists(final)||File.Exists(final))throw new UpdateException("exists");
        using var archive=Open(zip);
        var plan=Plan(archive,version);
        var staging=Path.Combine(root,".staging-"+version.Text+"-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(staging);
        try
        {
            var inside=staging+Path.DirectorySeparatorChar;
            foreach(var item in plan)
            {
                ct.ThrowIfCancellationRequested();
                var target=Path.GetFullPath(Path.Combine(staging,item.Relative.Replace('/',Path.DirectorySeparatorChar)));
                if(!target.StartsWith(inside,StringComparison.OrdinalIgnoreCase))throw new UpdateException("bad_package");
                if(item.Folder){Directory.CreateDirectory(target);continue;}
                Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                using var input=item.Entry.Open();
                using var output=new FileStream(target,FileMode.CreateNew,FileAccess.Write,FileShare.None,1<<16);
                CopyExactly(input,output,item.Entry.Length);
            }
            // Directory.Move never replaces an existing folder; it fails instead.
            if(Directory.Exists(final)||File.Exists(final))throw new UpdateException("exists");
            Directory.Move(staging,final);
            return final;
        }
        catch(InvalidDataException e){throw new UpdateException("bad_package",inner:e);}
        catch(IOException e)when(StorageFailure.IsFull(e)){throw new UpdateException("disk_full",inner:e);}
        catch(UnauthorizedAccessException e){throw new UpdateException("no_access",inner:e);}
        catch(IOException e){throw new UpdateException("install_failed",inner:e);}
        finally{if(Directory.Exists(staging))DeleteTree(staging);}
    }

    sealed record Planned(ZipArchiveEntry Entry,string Relative,bool Folder);
    static ZipArchive Open(string zip)
    {
        try{return ZipFile.OpenRead(zip);}
        catch(InvalidDataException e){throw new UpdateException("bad_package",inner:e);}
    }
    static List<Planned> Plan(ZipArchive archive,ReleaseVersion version)
    {
        var prefix="releases/"+version.Text+"/";
        var plan=new List<Planned>();var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);long total=0;
        if(archive.Entries.Count>MaxEntries)throw new UpdateException("bad_package");
        foreach(var entry in archive.Entries)
        {
            var name=entry.FullName.Replace('\\','/');
            var folder=name.EndsWith('/');
            // Any entry that could point outside the zip's own folder makes the whole package suspect.
            if(!Safe(name.TrimEnd('/')))throw new UpdateException("bad_package");
            if(!name.StartsWith(prefix,StringComparison.Ordinal))continue;
            var relative=name[prefix.Length..].TrimEnd('/');
            if(relative.Length==0)continue;
            if(folder&&entry.Length!=0||!seen.Add(relative))throw new UpdateException("bad_package");
            total+=entry.Length;
            if(total>MaxReleaseBytes)throw new UpdateException("bad_package");
            plan.Add(new(entry,relative,folder));
        }
        foreach(var required in Required)
            if(!plan.Any(p=>!p.Folder&&p.Relative.Equals(required,StringComparison.OrdinalIgnoreCase)))throw new UpdateException("bad_package");
        return plan;
    }
    // A relative path made of ordinary names: no root, drive, stream, "." or "..", and nothing Windows would trim.
    static bool Safe(string path)
    {
        if(path.Length==0||path.Length>400)return false;
        foreach(var part in path.Split('/'))
        {
            if(part.Length==0||part is "." or ".."||part.EndsWith('.')||part.EndsWith(' ')||part.StartsWith(' '))return false;
            if(part.Any(c=>c<32||"<>:\"|?*\\".Contains(c)))return false;
        }
        return true;
    }
    static void CopyExactly(Stream input,Stream output,long length)
    {
        var buffer=new byte[1<<16];long done=0;int read;
        while((read=input.Read(buffer,0,buffer.Length))>0)
        {
            done+=read;
            if(done>length)throw new UpdateException("bad_package");
            output.Write(buffer,0,read);
        }
        if(done!=length)throw new UpdateException("bad_package");
    }
    internal static void RejectLinks(string path)
    {
        try{PrivateStorage.RejectLinks(path);}
        catch(IOException e){throw new UpdateException("install_failed",inner:e);}
    }
    internal static void DeleteTree(string path)
    {
        try
        {
            // Only folders this updater made are removed, and links inside them are never followed.
            foreach(var entry in new DirectoryInfo(path).EnumerateFileSystemInfos("*",SearchOption.TopDirectoryOnly))
            {
                if(entry is DirectoryInfo directory&&(directory.Attributes&FileAttributes.ReparsePoint)==0)DeleteTree(directory.FullName);
                else if(entry is DirectoryInfo link)link.Delete();
                else{entry.Attributes=FileAttributes.Normal;entry.Delete();}
            }
            Directory.Delete(path);
        }
        catch(IOException){}
        catch(UnauthorizedAccessException){}
    }
}
