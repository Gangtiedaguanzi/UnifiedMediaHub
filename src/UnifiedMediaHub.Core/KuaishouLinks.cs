namespace UnifiedMediaHub.Core;

// Validate the original text before Uri can remove dot segments or turn a backslash into '/'.
internal static class KuaishouLinks
{
    static bool IsId(string? value) => value is { Length: > 0 and <= 64 }
        && value.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-');

    // Chat apps can copy a short link as [url](url). Never choose between two targets.
    internal static string UnwrapCopiedLink(string text)
    {
        if (!text.StartsWith('[') || !text.EndsWith(')')) return text;
        int split = text.IndexOf("](", StringComparison.Ordinal);
        if (split <= 1) return text;
        var link = text.AsSpan(1, split - 1);
        if (!link.StartsWith("https://v.kuaishou.com/", StringComparison.OrdinalIgnoreCase) &&
            !link.StartsWith("https://www.kuaishou.com/", StringComparison.OrdinalIgnoreCase)) return text;
        return link.SequenceEqual(text.AsSpan(split + 2, text.Length - split - 3)) && !text.Any(char.IsWhiteSpace)
            ? link.ToString() : text;
    }

    public static bool IsStandalone(string text, int start, int length)
    {
        // Never extract a nested URL or silently truncate a whitespace-split path.
        if (start > 0 && text[start - 1] is ':' or '=' or '/' or '\\' or '?' or '&' or '#' or '@') return false;
        var rest = text.AsSpan(start + length).TrimStart();
        return rest.IsEmpty || rest[0] is not ('/' or '\\' or '?' or '#');
    }

    static bool SafeOrigin(string raw, string host) =>
        (raw.StartsWith($"https://{host}/", StringComparison.OrdinalIgnoreCase)
        || raw.StartsWith($"https://{host}:443/", StringComparison.OrdinalIgnoreCase))
        && !raw.Any(c => char.IsWhiteSpace(c) || char.IsControl(c) || c is '\\' or '#');

    internal static bool TryRoute(string raw, string host, out string? directId, out string? error)
    {
        directId = null;
        error = "请粘贴快手单条作品的 HTTPS 链接，或只含一个作品链接的分享文案。";
        if (raw.Length > 4096 || !SafeOrigin(raw, host)) return false;
        var path = raw[raw.IndexOf('/', "https://".Length)..];
        if (path.Contains("://", StringComparison.Ordinal)) return false;
        var query = path.IndexOf('?');
        var parameters = query >= 0 ? path[(query+1)..] : "";
        if (query >= 0) path = path[..query];
        if (path.Length <= 1) return false;
        if (path.EndsWith('/')) path = path[..^1];
        var parts = path[1..].Split('/');
        if (host == "v.kuaishou.com") return parts is [var code] && IsId(code);
        if (host != "www.kuaishou.com") return false;
        if (parts is ["f", var share]) return IsId(share);
        if (parts is ["short-video" or "photo", var work] && IsId(work))
        {
            // Validate identity before dropping share parameters from the job.
            // Mirror the worker's matchingPhotoId check, including encoded keys.
            var seen = false;
            foreach (var parameter in parameters.Split('&',StringSplitOptions.RemoveEmptyEntries))
            {
                var key = parameter.Split('=',2)[0];
                if (!Uri.UnescapeDataString(key).Equals("photoId",StringComparison.OrdinalIgnoreCase)) continue;
                if (seen || parameter != "photoId="+work)
                {
                    error = "快手链接的作品编号重复或不一致，请从原作品重新分享。";
                    return false;
                }
                seen = true;
            }
            directId = work;
            return true;
        }

        // These are rejections, never provisional list sources.
        var list = parts switch
        {
            ["liked" or "likes", ..] => "喜欢",
            ["saved_folder", ..] or ["saved", _, ..] => "指定收藏夹",
            ["saved"] => "全部收藏",
            ["profile", ..] => "作者作品",
            _ => null
        };
        if (list != null) error = $"请从快手的“{list}”列表打开一条作品，点“分享 → 复制链接”，再粘贴到这里。";
        return false;
    }

    public static bool TryClassify(string raw, string host, out SourceRequest? source, out string? error)
    {
        source = null;
        // A short link can run directly into Chinese copy instructions. Keep the whole
        // input for validation if the suffix could contain another URL or query.
        const string punctuation = "。，！？；、";
        int boundary = raw.AsSpan().IndexOfAny(punctuation);
        if (boundary > 0 && !raw.Contains('?'))
        {
            var tail = raw[boundary..];
            if (tail.All(punctuation.Contains) ||
                (host == "v.kuaishou.com" && tail.Contains("快手") &&
                 tail.All(c => c is >= '\u4e00' and <= '\u9fff' || punctuation.Contains(c))))
                raw = raw[..boundary];
        }
        if (!TryRoute(raw, host, out _, out error)) return false;
        // Do not write tracking parameters from shared links to the job database.
        source = new() { Platform = "kuaishou", Kind = "single", Label = host, Url = raw.Split('?', 2)[0] };
        error = null;
        return true;
    }

    public static bool MatchesWork(string? id, string? url) => IsId(id)
        && (string.IsNullOrEmpty(url) || TryRoute(url, "www.kuaishou.com", out var directId, out _) && directId == id);

    public static bool AllowsPreview(string raw, string host)
    {
        if (raw.Length > 8192 || raw.Contains('?') || !SafeOrigin(raw, host)) return false;
        if (host == "www.kuaishou.com") return true;
        return (host.EndsWith(".kwimgs.com", StringComparison.Ordinal)
             || host.EndsWith(".yximgs.com", StringComparison.Ordinal)
             || host.EndsWith(".kwaicdn.com", StringComparison.Ordinal))
            && host.Split('.').All(part => part.Length > 0 && part.All(c => char.IsAsciiLetterOrDigit(c) || c == '-'));
    }
}
