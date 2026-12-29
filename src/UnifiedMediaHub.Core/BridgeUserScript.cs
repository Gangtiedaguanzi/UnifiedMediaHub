using System.Text.RegularExpressions;
namespace UnifiedMediaHub.Core;
// The Douyin userscript ships inside the app, so the bridge port can hand Tampermonkey the copy that matches this version.
public static class BridgeUserScript
{
 public const string Path="/bridge/v1/douyin/umh-douyin-bridge.user.js";
 const string DefaultBase="http://localhost:47631/";
 static readonly Lazy<string> text=new(()=>{using var stream=typeof(BridgeUserScript).Assembly.GetManifestResourceStream("UnifiedMediaHub.Bridge.UserScript")??throw new InvalidOperationException("Bridge userscript is missing.");using var reader=new StreamReader(stream);return reader.ReadToEnd();});
 static readonly Lazy<string> version=new(()=>Regex.Match(text.Value,@"^// @version[ \t]+([0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4})[ \t]*\r?$",RegexOptions.Multiline|RegexOptions.CultureInvariant) is {Success:true} m?m.Groups[1].Value:throw new InvalidOperationException("Bridge userscript has no version."));
 public static string Version=>version.Value;
 // Install and update addresses follow the port the manager actually listens on.
 public static string For(int port)=>text.Value.Replace(DefaultBase,$"http://localhost:{port}/",StringComparison.Ordinal);
 public static string InstallUrl(int port)=>$"http://localhost:{port}{Path}";
 // Scripts before 0.2.0 send no version and cannot continue a long list past its first batch.
 public static bool Outdated(string? reported)=>reported==null||!System.Version.TryParse(reported,out var sent)||sent<System.Version.Parse(Version);
}
