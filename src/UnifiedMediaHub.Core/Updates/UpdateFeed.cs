using System.Text.Json;
using System.Text.RegularExpressions;
namespace UnifiedMediaHub.Core.Updates;

public sealed record UpdateRelease(ReleaseVersion Version,string Tag,string Title,string Notes,string AssetName,Uri AssetUrl,long Size,string? Sha256,Uri PageUrl)
{
    // Without GitHub's SHA-256 for the zip there is nothing trustworthy to check the download against.
    public bool Installable=>Sha256!=null;
}
public sealed record UpdateCheck(ReleaseVersion Current,UpdateRelease? Newer);

// Reads GitHub's release list for the public repository and picks the newest program release.
public static class UpdateFeed
{
    // The private and the public build both read the public repository, so both see the same releases.
    public const string Repository="Gangtiedaguanzi/UnifiedMediaHub";
    public static readonly Uri ReleasesApi=new($"https://api.github.com/repos/{Repository}/releases?per_page=30");
    public static readonly Uri ReleasesPage=new($"https://github.com/{Repository}/releases");
    public static string AssetName(ReleaseVersion version)=>$"UnifiedMediaHub-{version.Text}-win-x64.zip";
    const long MaxAssetBytes=4L*1024*1024*1024;
    static readonly Regex Digest=new("^sha256:([0-9a-fA-F]{64})$",RegexOptions.CultureInvariant);

    public static UpdateCheck Evaluate(string json,ReleaseVersion current)
    {
        JsonDocument document;
        try{document=JsonDocument.Parse(json);}
        catch(JsonException e){throw new UpdateException("bad_feed",inner:e);}
        using(document)
        {
            if(document.RootElement.ValueKind!=JsonValueKind.Array)throw new UpdateException("bad_feed");
            UpdateRelease? newest=null;
            foreach(var release in document.RootElement.EnumerateArray())
                if(Read(release) is {} candidate&&(newest==null||candidate.Version.CompareTo(newest.Version)>0))newest=candidate;
            return new(current,newest!=null&&newest.Version.CompareTo(current)>0?newest:null);
        }
    }

    // A program release: not a draft, tagged v<version>, with the zip named after that same version.
    static UpdateRelease? Read(JsonElement release)
    {
        if(release.ValueKind!=JsonValueKind.Object||release.TryGetProperty("draft",out var draft)&&draft.ValueKind==JsonValueKind.True)return null;
        var tag=Text(release,"tag_name");
        if(!ReleaseVersion.TryParseTag(tag,out var version))return null;
        if(!release.TryGetProperty("assets",out var assets)||assets.ValueKind!=JsonValueKind.Array)return null;
        var name=AssetName(version);
        foreach(var asset in assets.EnumerateArray())
        {
            if(asset.ValueKind!=JsonValueKind.Object||Text(asset,"name")!=name)continue;
            if(Text(asset,"state") is {} state&&state!="uploaded")return null;
            if(!asset.TryGetProperty("size",out var sizeValue)||sizeValue.ValueKind!=JsonValueKind.Number||!sizeValue.TryGetInt64(out var size)||size<=0||size>MaxAssetBytes)return null;
            var digest=Text(asset,"digest") is {} value&&Digest.Match(value) is {Success:true} match?match.Groups[1].Value.ToLowerInvariant():null;
            // Addresses are built here from the tag; a link in the feed is never followed.
            var escapedTag=Uri.EscapeDataString(tag!);
            return new(version,tag!,Text(release,"name") is {Length:>0} title?Clean(title):tag!,Notes(Text(release,"body")),name,
                new($"https://github.com/{Repository}/releases/download/{escapedTag}/{name}"),size,digest,
                new($"https://github.com/{Repository}/releases/tag/{escapedTag}"));
        }
        return null;
    }
    static string? Text(JsonElement value,string name)=>value.TryGetProperty(name,out var property)&&property.ValueKind==JsonValueKind.String?property.GetString():null;

    // The release text's "这一版的改动" list as a few plain lines; download instructions are left out.
    internal static string Notes(string? body)
    {
        if(string.IsNullOrWhiteSpace(body))return "";
        var lines=body.Replace("\r","").Split('\n');
        var start=Array.FindIndex(lines,l=>l.StartsWith('#')&&l.Contains("改动"));
        var section=start>=0?lines.Skip(start+1).TakeWhile(l=>!l.StartsWith('#')):lines.TakeWhile(l=>!l.StartsWith('#'));
        var text=string.Join("\n",section.Select(Clean).Where(l=>l.Length>0).Take(8));
        return text.Length>500?text[..500]+"…":text;
    }
    static string Clean(string line)
    {
        line=Regex.Replace(line,@"!?\[([^\]]*)\]\([^)]*\)","$1").Replace("**","").Replace("`","").Trim();
        if(line.StartsWith("- ")||line.StartsWith("* "))line="· "+line[2..].Trim();
        return new string(line.Where(c=>!char.IsControl(c)).ToArray());
    }
}
