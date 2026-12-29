using System.Diagnostics.CodeAnalysis;
using System.Text.RegularExpressions;
namespace UnifiedMediaHub.Core.Updates;

// A release name such as 0.1.0-preview.75, ordered by SemVer 2.0 rules: numbers compare as numbers
// (preview.9 < preview.10) and a version without a suffix is newer than any preview of it.
// The name is also the folder under releases\, so only plain letters, digits, dots and hyphens pass.
public sealed class ReleaseVersion : IComparable<ReleaseVersion>
{
    const string Number=@"(?:0|[1-9][0-9]{0,8})";
    const string Label=@"(?:0|[1-9][0-9]{0,8}|[0-9]*[A-Za-z-][0-9A-Za-z-]*)";
    static readonly Regex Shape=new($@"^({Number})\.({Number})\.({Number})(?:-({Label}(?:\.{Label})*))?$",RegexOptions.CultureInvariant);
    readonly int[] core;
    readonly string[] suffix;
    public string Text {get;}
    ReleaseVersion(string text,int[] core,string[] suffix){Text=text;this.core=core;this.suffix=suffix;}

    public static bool TryParse(string? text,[NotNullWhen(true)] out ReleaseVersion? version)
    {
        version=null;
        if(text is null||text.Length>64)return false;
        var match=Shape.Match(text);
        if(!match.Success)return false;
        version=new(text,[int.Parse(match.Groups[1].Value),int.Parse(match.Groups[2].Value),int.Parse(match.Groups[3].Value)],match.Groups[4].Success?match.Groups[4].Value.Split('.'):[]);
        return true;
    }
    // Program releases are tagged v<version>; other tags (for example the tdl engine) are not ours.
    public static bool TryParseTag(string? tag,[NotNullWhen(true)] out ReleaseVersion? version)
    {
        version=null;
        return tag is ['v',..] && TryParse(tag[1..],out version);
    }

    public int CompareTo(ReleaseVersion? other)
    {
        if(other is null)return 1;
        for(var i=0;i<3;i++)if(core[i]!=other.core[i])return core[i]<other.core[i]?-1:1;
        // No suffix means the finished version, which is newer than its previews.
        var finished=(suffix.Length==0?1:0)-(other.suffix.Length==0?1:0);
        if(finished!=0||suffix.Length==0)return finished;
        for(var i=0;i<Math.Min(suffix.Length,other.suffix.Length);i++)
        {
            var order=CompareLabel(suffix[i],other.suffix[i]);
            if(order!=0)return order;
        }
        return suffix.Length.CompareTo(other.suffix.Length);
    }
    static int CompareLabel(string a,string b)
    {
        var aNumber=a.All(char.IsAsciiDigit);var bNumber=b.All(char.IsAsciiDigit);
        // Numbers have no leading zeros (the pattern refuses them), so a longer number is a larger one.
        if(aNumber&&bNumber)return a.Length!=b.Length?a.Length.CompareTo(b.Length):Math.Sign(string.CompareOrdinal(a,b));
        if(aNumber!=bNumber)return aNumber?-1:1;
        return Math.Sign(string.CompareOrdinal(a,b));
    }
    public override string ToString()=>Text;
}
