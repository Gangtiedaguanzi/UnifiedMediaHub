namespace UnifiedMediaHub.Core.Runtime;

// Mirror the Node allowlist. The worker independently rejects paths, links and absent files.
// Passing the preferred absolute path if none exists lets non-browser tasks still proceed.
public static class InstalledBrowser
{
    public static string Resolve()
    {
        if (!OperatingSystem.IsWindows() && !OperatingSystem.IsMacOS())
            throw new PlatformNotSupportedException();
        return Choose(OperatingSystem.IsMacOS(), File.Exists);
    }
    // Only the desktop release runner checks this. Keep an absolute placeholder
    // for Telegram and bridge jobs even on machines with no installed browser.
    public static WorkerEvent? Prepare(WorkerRequest request, bool macOS, Func<string,bool> exists)
    {
        var (path, found) = Select(macOS, exists);
        request.Paths.BrowserExecutable = path;
        if (found || request.Source.Kind == "bridge" ||
            request.Source.Platform is not ("x" or "douyin" or "xiaohongshu" or "kuaishou")) return null;
        if (request.Source.Platform == "kuaishou" &&
            (request.Source.Kind != "single" || request.Operation is not ("scan" or "download"))) return null;
        var needsBrowser = request.Operation switch
        {
            "listFolders" => request.Source.Platform is "douyin" or "xiaohongshu",
            "scan" or "download" when request.Source is {Platform:"douyin", Kind:"saved_folder"} => false,
            "download" when request.CaptionsOnly && request.Source.Platform=="xiaohongshu" => true,
            "download" => request.Items?.Any(i => i.Selected && (!i.MediaResolved || i.Media.Count > 0)) == true,
            "login" or "scan" => true,
            _ => false
        };
        return needsBrowser ? new WorkerEvent
        {
            RequestId = request.RequestId, Type = "complete", Status = "needs_action",
            ReasonCode = "browser_not_installed", Completeness = "unknown"
        } : null;
    }

    public static string Choose(bool macOS, Func<string,bool> exists) => Select(macOS, exists).Path;

    static (string Path, bool Found) Select(bool macOS, Func<string,bool> exists)
    {
        string[] paths = macOS
        ? [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
          ]
        : [
            @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
            @"C:\Program Files\Google\Chrome\Application\chrome.exe",
            @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
          ];
        return paths.FirstOrDefault(exists) is string path ? (path, true) : (paths[0], false);
    }
}
