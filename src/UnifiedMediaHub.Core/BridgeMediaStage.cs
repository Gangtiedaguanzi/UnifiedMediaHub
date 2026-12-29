using System.Text.RegularExpressions;
namespace UnifiedMediaHub.Core;
// Holding area for Douyin videos that only the viewer's own Edge session may fetch (friend-only or follower-only works).
// The userscript fetches such a video in Edge and uploads it here in chunks; the download step then reads it from here
// instead of the network. One file per work and source URL: <work>-<first 16 hex of SHA-256(url)>.media.
public sealed class BridgeMediaStage
{
 public const long MaxFileBytes=1L<<30, MaxTotalBytes=4L<<30;
 public static readonly TimeSpan Lifetime=TimeSpan.FromHours(24);
 static readonly Regex Work=new("^[0-9]{1,32}$",RegexOptions.CultureInvariant),Hash=new("^[a-f0-9]{64}$",RegexOptions.CultureInvariant);
 readonly object gate=new();
 public string Root{get;}
 readonly long maxTotal;
 public BridgeMediaStage(string dataRoot,long maxTotal=MaxTotalBytes){Root=Path.Combine(Path.GetFullPath(dataRoot),"private","bridge-media");this.maxTotal=maxTotal;}
 public static string Name(string work,string urlHash)=>Work.IsMatch(work)&&Hash.IsMatch(urlHash)?$"{work}-{urlHash[..16]}":throw new InvalidDataException();
 public sealed record Progress(long Received,bool Complete);
 // Chunks arrive in order: offset 0 starts the file again, later chunks must continue exactly where the file ends.
 public Progress Append(string work,string urlHash,long offset,long total,ReadOnlySpan<byte> chunk,DateTimeOffset now)
 {
  var name=Name(work,urlHash);if(total is <1 or >MaxFileBytes||offset<0||chunk.Length<1||offset+chunk.Length>total)throw new InvalidDataException();
  lock(gate)
  {
   Directory.CreateDirectory(Root);PrivateStorage.RejectLinks(Root);Prune(now);
   var part=Path.Combine(Root,name+".part");PrivateStorage.RejectLinks(part);
   if(offset==0){if(Used(part)+total>maxTotal)throw new BridgeStageFullException();File.Delete(part);}
   else if(!File.Exists(part)||new FileInfo(part).Length!=offset)throw new InvalidDataException();
   using(var stream=new FileStream(part,offset==0?FileMode.CreateNew:FileMode.Append,FileAccess.Write,FileShare.None)){stream.Write(chunk);stream.Flush(true);}
   var received=offset+chunk.Length;if(received<total)return new(received,false);
   if(!Playable(part)){File.Delete(part);throw new InvalidDataException();}
   var done=Path.Combine(Root,name+".media");PrivateStorage.RejectLinks(done);File.Move(part,done,true);return new(received,true);
  }
 }
 // MP4 (ftyp box) or Matroska/WebM; anything else is refused rather than saved as a video.
 static bool Playable(string file){Span<byte> head=stackalloc byte[12];using var s=File.OpenRead(file);if(s.Read(head)<12)return false;return head[4..8].SequenceEqual("ftyp"u8)||head[..4].SequenceEqual(new byte[]{0x1a,0x45,0xdf,0xa3});}
 long Used(string except)=>Directory.EnumerateFiles(Root).Where(f=>!string.Equals(f,except,StringComparison.OrdinalIgnoreCase)).Sum(f=>new FileInfo(f).Length);
 void Prune(DateTimeOffset now){foreach(var file in Directory.EnumerateFiles(Root))if(now.UtcDateTime-File.GetLastWriteTimeUtc(file)>Lifetime)try{File.Delete(file);}catch(IOException){}}
}
public sealed class BridgeStageFullException():Exception("The bridge media holding area is full.");
