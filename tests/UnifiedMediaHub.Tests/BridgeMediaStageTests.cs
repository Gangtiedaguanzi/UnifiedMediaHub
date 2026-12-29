using System.Net;using System.Net.Sockets;using System.Security.Cryptography;using System.Text;using UnifiedMediaHub.Core;using Xunit;
namespace UnifiedMediaHub.Tests;
// Friend-only or follower-only Douyin videos are fetched by the userscript in Edge and handed over in chunks.
public sealed class BridgeMediaStageTests:IDisposable
{
 readonly string root=Path.Combine(Path.GetTempPath(),"umh-bridge-media-"+Guid.NewGuid().ToString("N"));
 public BridgeMediaStageTests()=>Directory.CreateDirectory(root);
 public void Dispose(){try{Directory.Delete(root,true);}catch(IOException){}}
 const string Url="https://video-web-cn.douyin.com/synthetic/abc/video/tos/?a=6383&br=1";
 static string Hash(string url)=>Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(new Uri(url).AbsoluteUri)));
 static byte[] Mp4(int size){var bytes=new byte[size];Array.Fill(bytes,(byte)7);new byte[]{0,0,0,24,(byte)'f',(byte)'t',(byte)'y',(byte)'p'}.CopyTo(bytes,0);return bytes;}
 static int Port(){var l=new TcpListener(IPAddress.Loopback,0);l.Start();var port=((IPEndPoint)l.LocalEndpoint).Port;l.Stop();return port;}

 [Fact]public void OrderedChunksBecomeOneHeldVideoNamedLikeTheWorkerExpects()
 {
  var stage=new BridgeMediaStage(root);var video=Mp4(10_000);var hash=Hash(Url);var now=DateTimeOffset.UtcNow;
  Assert.Equal(new BridgeMediaStage.Progress(4000,false),stage.Append("7164034007754198307",hash,0,video.Length,video.AsSpan(0,4000),now));
  Assert.Throws<InvalidDataException>(()=>stage.Append("7164034007754198307",hash,3000,video.Length,video.AsSpan(3000,1000),now));
  Assert.Equal(new BridgeMediaStage.Progress(10_000,true),stage.Append("7164034007754198307",hash,4000,video.Length,video.AsSpan(4000),now));
  var held=Path.Combine(root,"private","bridge-media","7164034007754198307-"+hash[..16]+".media");
  Assert.Equal(video,File.ReadAllBytes(held));Assert.False(File.Exists(Path.ChangeExtension(held,".part")));
 }
 [Fact]public void BadNamesSizesAndNonVideosAreRefused()
 {
  var stage=new BridgeMediaStage(root);var hash=Hash(Url);var now=DateTimeOffset.UtcNow;var video=Mp4(100);
  foreach(var (work,h) in new[]{("../1",hash),("12a",hash),("1",hash.ToUpperInvariant()),("1",hash[..63])})Assert.Throws<InvalidDataException>(()=>stage.Append(work,h,0,video.Length,video,now));
  Assert.Throws<InvalidDataException>(()=>stage.Append("1",hash,0,BridgeMediaStage.MaxFileBytes+1,video,now));
  Assert.Throws<InvalidDataException>(()=>stage.Append("1",hash,0,50,video,now));
  var page=Encoding.UTF8.GetBytes("<html>not a video</html>");Assert.Throws<InvalidDataException>(()=>stage.Append("2",hash,0,page.Length,page,now));
  Assert.Empty(Directory.EnumerateFiles(Path.Combine(root,"private","bridge-media"),"2-*"));
 }
 [Fact]public void HoldingAreaIsBoundedAndForgetsOldFiles()
 {
  var stage=new BridgeMediaStage(root,250);var hash=Hash(Url);var now=DateTimeOffset.UtcNow;var video=Mp4(100);
  stage.Append("1",hash,0,video.Length,video,now);var held=Directory.EnumerateFiles(Path.Combine(root,"private","bridge-media")).Single();
  File.SetLastWriteTimeUtc(held,now.UtcDateTime-BridgeMediaStage.Lifetime-TimeSpan.FromMinutes(1));
  stage.Append("2",hash,0,video.Length,video,now);Assert.False(File.Exists(held));
  stage.Append("3",hash,0,video.Length,video,now);Assert.Throws<BridgeStageFullException>(()=>stage.Append("4",hash,0,video.Length,video,now));
 }
 [Fact]public async Task EndpointTakesChunksOnlyWithThePairingTokenAndNeverFromWebPages()
 {
  var pairing=new BridgePairing(root);await using var endpoint=new BridgeEndpoint(pairing,(_p,_ct)=>Task.FromResult(new BridgeImportResult("unused",0))){Media=new BridgeMediaStage(root)};var port=Port();endpoint.Start(port);
  using var client=new HttpClient(new HttpClientHandler{UseProxy=false});var video=Mp4(6000);var hash=Hash(Url);
  HttpRequestMessage Chunk(int offset,int length,string? token,string? origin=null){var r=new HttpRequestMessage(HttpMethod.Post,$"http://127.0.0.1:{port}{BridgeEndpoint.MediaPath}"){Content=new ByteArrayContent(video,offset,length)};r.Content.Headers.ContentType=new("application/octet-stream");if(token!=null)r.Headers.Add("X-UMH-Bridge-Token",token);if(origin!=null)r.Headers.Add("Origin",origin);r.Headers.Add("X-UMH-Work","7164034007754198307");r.Headers.Add("X-UMH-Url-Hash",hash);r.Headers.Add("X-UMH-Offset",offset.ToString());r.Headers.Add("X-UMH-Total",video.Length.ToString());return r;}
  using(var r=await client.SendAsync(Chunk(0,3000,"wrong-token")))Assert.Equal(HttpStatusCode.Unauthorized,r.StatusCode);
  using(var r=await client.SendAsync(Chunk(0,3000,pairing.Token,"https://www.douyin.com")))Assert.Equal(HttpStatusCode.Forbidden,r.StatusCode);
  using(var r=await client.SendAsync(Chunk(0,3000,pairing.Token))){Assert.Equal(HttpStatusCode.OK,r.StatusCode);Assert.Contains("\"complete\":false",await r.Content.ReadAsStringAsync());}
  using(var r=await client.SendAsync(Chunk(3000,3000,pairing.Token))){Assert.Equal(HttpStatusCode.OK,r.StatusCode);Assert.Contains("\"complete\":true",await r.Content.ReadAsStringAsync());}
  Assert.Equal(video,File.ReadAllBytes(Path.Combine(root,"private","bridge-media","7164034007754198307-"+hash[..16]+".media")));
 }
}
