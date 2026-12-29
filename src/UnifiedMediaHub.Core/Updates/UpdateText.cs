namespace UnifiedMediaHub.Core.Updates;

// Plain sentences for the Settings page. Every failure leaves the running version as it was.
public static class UpdateText
{
    public static string Size(long bytes)=>bytes>=1024L*1024*1024?$"{bytes/1024d/1024/1024:F1} GB":$"{Math.Max(1,(long)Math.Round(bytes/1024d/1024))} MB";

    public static string Problem(string? problem)=>problem switch
    {
        "dev"=>"这是从源码自己构建的版本，不能在程序里更新；请用 git pull 和 setup.ps1 更新。",
        "smoke"=>"离线测试模式：只用模拟的发布信息，不会下载或安装。",
        "data"=>"数据目录不在安装文件夹里，不能在程序里更新，请按使用说明手动更新。",
        _=>"程序不在标准的安装文件夹结构里，不能在程序里更新，请按使用说明手动更新。",
    };

    public static string Error(UpdateException error)=>error.Code switch
    {
        "offline"=>"连不上 GitHub。请检查网络（或代理）后再点一次。",
        "rate_limited"=>error.RetryAt is {} at?$"GitHub 暂时限制了查询次数，请在 {at.ToLocalTime():HH:mm} 以后再试。":"GitHub 暂时限制了查询次数，请过一会儿再试。",
        "server_error"=>"GitHub 暂时没有正常回应，请稍后再试。",
        "not_found"=>"GitHub 上找不到这个版本的文件，可能已被撤下。请稍后重新检查更新。",
        "bad_feed"=>"GitHub 返回的版本信息看不懂，这次没有更新。",
        "no_checksum"=>"这个版本没有提供校验值，不能在程序里安装。请点“打开发布页面”手动下载。",
        "interrupted"=>"下载中断了。已下载的部分保留着，再点一次“下载并安装”会接着下载。",
        "hash_mismatch"=>"下载的文件校验不通过，已经删除。请再点一次重新下载。",
        "bad_package"=>"下载的安装包内容不对，没有安装。",
        "disk_full"=>error.NeededBytes>0?$"安装文件夹所在的磁盘空间不够，还差约 {Size(error.NeededBytes)}。请清理后再试。":"安装文件夹所在的磁盘空间不够。请清理后再试。",
        "no_access"=>"没有权限写入安装文件夹。当前版本没有改动。",
        "exists"=>"安装文件夹里已经有这个版本的文件夹，没有改动它。",
        "exists_broken"=>"安装文件夹里已经有这个版本，但文件检查不通过。没有改动它；请删掉 releases 里这个版本的文件夹后再试。",
        "busy"=>"还有扫描、下载或登录在进行。等它们结束（或先停止）后再更新。",
        "busy_installed"=>"新版本已经下载好，但现在有任务在运行，还没有切换。等任务结束后再点一次“下载并安装”，会直接切换。",
        "not_newer"=>"这个版本不比当前版本新，不需要安装。",
        "verify_failed"=>"新版本的文件检查没有通过，已删除新版本文件夹。当前版本没有改动。",
        "activate_failed"=>"切换版本没有成功，仍在使用当前版本。",
        _=>"安装没有完成。当前版本没有改动。",
    };

    public static string Stage(UpdateProgress progress)=>progress.Stage switch
    {
        "download"=>$"正在下载：{Size(progress.Done)} / {Size(progress.Total)}",
        "hash"=>"正在核对下载的文件…",
        "extract"=>"正在解压到新的版本文件夹…",
        "verify"=>"正在检查新版本的每个文件…",
        "activate"=>"正在切换到新版本…",
        _=>"正在处理…",
    };
}
