namespace UnifiedMediaHub.Core;

public static class UserText
{
    public const string KuaishouUnsupported="快手提供的文件格式暂不支持，已停止保存。";
    public const string KuaishouLogin="快手要求登录，本版本暂不接入快手账号。请在快手查看原作品及保存许可。";
    public const string KuaishouConfirmSave="网页未确认保存权限。请在快手 App 核对这条作品，仅在确认允许下载到本地时继续。90 秒内不确认将停止。";
    public const string XProfileEmpty="这次未读到可保存的 X 作者作品。请核对主页、内容可见范围和登录状态，或改用单条帖子链接。";
    public static string LoginAction(SourceRequest? source,string? code,bool waiting)
        =>source?.Platform=="kuaishou"&&code=="save_permission_unknown"&&waiting?KuaishouConfirmSave:
        source is {Platform:"x",Kind:"profile"}&&code=="history_unproven"&&!waiting?XProfileEmpty:
        source?.Platform=="kuaishou"&&code=="auth_required"?KuaishouLogin:
        source?.Platform=="kuaishou"&&code=="media_unsupported"?KuaishouUnsupported:source is {Platform:"x",Label:"手动登录"}&&code=="auth_required"
        ?waiting?"在打开的浏览器里登录 X，完成后点'我已完成登录'或直接关闭该窗口。":"没有检测到 X 登录。若推特一直停在'确认你的帐户'，可能是推特的风控，请稍后再试，或先在常用浏览器里完成验证。"
        :Error(code);
    public static string? JobMessage(string? message)=>message=="Operation interrupted; resume requires explicit action."?"上次操作意外中断。请手动选择重新扫描或继续下载；不会自动恢复。":message;
    public static string Platform(string? value)=>value switch {"x"=>"X", "telegram"=>"Telegram", "douyin"=>"抖音", "xiaohongshu"=>"小红书", "kuaishou"=>"快手",_=>"未知平台"};
    public static string Kind(string? value)=>value switch {"bridge"=>"Edge 桥接导入", "single"=>"单条作品", "profile"=>"作者作品", "saved"=>"全部收藏", "saved_folders"=>"收藏夹目录", "saved_folder"=>"收藏夹 / 专辑", "liked"=>"我的喜欢", "chat"=>"聊天 / 频道", "topic"=>"话题", "collection"=>"合集",_=>"来源"};
    public static string Status(string? value)=>value switch {"ready"=>"待开始", "scanning"=>"进行中", "downloading"=>"下载中", "paused"=>"已暂停", "needs_action"=>"需要处理", "completed"=>"已完成", "failed"=>"有失败", _=>"已中断"};
    public static string BridgeSummary(HubJob job,int itemCount,bool hasReceipts)
    {
        // A later batch may join a list that already has download receipts.
        var action=job.Status switch
        {
            "completed" when job.ReasonCode=="bridge_snapshot"=>"本批已导入",
            "completed" when hasReceipts=>"下载已完成",
            _=>Status(job.Status)
        };
        return $"{action} · 清单共 {itemCount} 项"+(job.Completeness=="complete"?"":" · 未确认全部");
    }
    public static string BridgeImported(int batch,int total,bool joined,bool scriptOutdated)=>
        (joined?$"已把 Edge 发来的 {batch} 条加到同一个清单，现在共 {total} 条。":$"已收到 Edge 发来的 {batch} 条。")
        +(!joined&&batch>=1000&&!scriptOutdated?"一次最多发 1000 条；还有更多时，在 Edge 面板点“继续加载”再点“发送”，会接着加到这个清单。":"")
        +(scriptOutdated?"Edge 里的桥接脚本是旧版。请到“设置 → 抖音 Edge 桥接”点“安装或更新脚本”。":"");
    public static string DownloadProgress(int done,int total)=>$"正在下载：已完成 {Math.Min(done,total)} / {total} 条。大文件是一批一批存的，数字会隔一会儿跳一次；可随时暂停，已完成的会保留。";
    public static string RateLimited(int seconds,DateTimeOffset now)
    {
        var wait=seconds>=3600?$"{(seconds+3599)/3600} 小时":$"{Math.Max(1,(seconds+59)/60)} 分钟";
        return $"平台要求等待约 {wait} 后再试（大约 {now.AddSeconds(seconds):HH:mm} 以后）。任务已停止，已下载的文件保留，之后点“下载所选”即可接着下。";
    }
    public static string DownloadRootUnavailable(string root)=>$"保存位置 {root} 现在不可用：所在磁盘没有连接，或者盘符变了。请接上磁盘，或者到“设置”页改保存位置并保存，再点下载。";
    // The exact navigation codes below also form the allowlist for stored diagnostics.
    static string? KuaishouNavigationError(string? code)=>code switch
    {
        "ks_button_only"=>"当前快手作品有保存按钮，但未找到可核对的下载链接。请在快手原页面查看该按钮。",
        "ks_menu_only"=>"当前快手作品有菜单，但未确认可用的下载链接。请在快手原页面查看菜单中的保存选项。",
        "ks_unbound_save"=>"网页上有保存入口，但无法确认它属于当前快手作品。已停止保存。",
        "ks_player_visible"=>"快手网页显示了播放器，未找到可核对的原件下载入口。若手机快手有“下载到本地”，可在手机端保存。",
        "ks_share_visible"=>"快手网页提供了分享，但未找到当前作品的下载入口。若手机快手有“下载到本地”，可在手机端保存。",
        "ks_before_timeout"=>"快手页面加载超时，尚未检测到主页面请求。",
        "ks_before_network"=>"快手页面加载时网络异常，尚未检测到主页面请求。",
        "ks_short_timeout"=>"已发出快手短链接请求，等待确认跳转时超时。",
        "ks_short_network"=>"已发出快手短链接请求，确认跳转前网络异常。",
        "ks_redirect_timeout"=>"已确认快手短链接跳转，目标页面请求尚未放行就已超时。",
        "ks_redirect_network"=>"已确认快手短链接跳转，目标页面请求放行前网络异常。",
        "ks_mobile_timeout"=>"已放行快手移动页面请求，等待页面主文档时超时。",
        "ks_mobile_network"=>"已放行快手移动页面请求，等待页面主文档时网络异常。",
        "ks_recheck_timeout"=>"快手移动分享页未响应，重新核对同一作品的桌面页也超时了。",
        "ks_recheck_network"=>"快手移动分享页未响应，重新核对同一作品的桌面页时网络异常。",
        "ks_confirm_direct"=>"快手分享已跳转到作品页，但页面没有响应。可在 90 秒内确认用同一作品的官方页面重试一次。",
        "ks_confirm_expired"=>"等待确认超时，已停止本次操作。已保存的文件会保留。",
        "ks_manual_timeout"=>"确认重试后，快手同一作品的官方页面仍超时。请先确认浏览器能打开原作品。",
        "ks_manual_network"=>"确认重试后，连接快手同一作品的官方页面时发生网络错误。请先确认浏览器能打开原作品。",
        "ks_chain_timeout"=>"进入快手桌面作品页前，跳转已用去至少一半的等待时间。整次导航超时，请稍后重试。",
        "ks_direct_timeout"=>"快手电脑端作品页加载超时，未能核对下载权限。若手机快手有“下载到本地”，可在手机端保存。",
        "ks_direct_network"=>"已放行快手作品直链请求，等待页面主文档时网络异常。",
        "ks_intercept_timeout"=>"快手页面加载超时，浏览器尚未完成请求拦截指令。",
        "ks_intercept_network"=>"快手页面加载时网络异常，浏览器尚未完成请求拦截指令。",
        _=>null
    };
    public static string Error(string? code)=>KuaishouNavigationError(code)??code switch
    {
        "download_root_unavailable"=>"保存位置现在不可用：所在磁盘没有连接，或者盘符变了。",
        "bridge_snapshot"=>"已收到 Edge 发来的这一批作品。",
        "bridge_restricted_media"=>"有仅朋友或粉丝可见的视频或实况图短视频，下载器不能直接取，要由 Edge 用你的登录状态传过来：在 Edge 打开作者主页，用桥接面板重新发送，等面板显示“受限视频已传送”后再点下载。已完成的文件会保留。",
        "bridge_refresh_required"=>"请在 Edge 打开原页面，用桥接脚本重新发送这些作品；已完成文件保留。",
        "bridge_account_mismatch"=>"Edge 提供的账号与管理器绑定账号不一致，请在清单上明确确认后再下载。",
        "auth_required"=>"需要登录或重新确认账号。请到“账号”页处理后手动继续。",
        "identity_unverified"=>"本次未能确认当前账号身份，操作已停止；这不代表登录失效。请稍后手动重试。",
        "folder_unverified"=>"本次未能读取可确认的收藏夹／专辑目录；未扫描全部收藏，请稍后重试。",
        "folder_members_unavailable"=>"当前版本尚未支持所选收藏夹内的作品扫描。",
        "challenge"=>"平台要求验证。请在本程序打开的浏览器内完成验证后继续。",
        "rate_limited"=>"平台限制了请求频率。任务已停止，请稍后手动重试。",
        "engine_limit"=>"这一批超出了单次处理的时间或大小上限，已停止，已完成的文件会保留。下载请再点一次“下载所选”接着下；扫描请缩小范围后重试。",
        "xhs_share_redirect"=>"小红书短链跳转未通过来源核对。请打开原笔记，复制浏览器中完整的笔记地址再试。",
        "xhs_share_wrong_page"=>"小红书分享没有打开对应的笔记或主页。请确认原页面，再复制完整地址。",
        "xhs_share_timeout"=>"打开小红书分享页超时。请确认原页面可以打开后重试。",
        "xhs_share_network"=>"小红书页面请求失败。请确认网络和原笔记页面后重试。",
        "xhs_access_denied"=>"小红书拒绝了本次访问。请先在专用浏览器确认对这篇笔记的访问权限。",
        "xhs_source_refresh"=>"小红书笔记链接缺少有效的分享信息。请从原笔记重新复制完整分享链接，或重新扫描原专辑。已保存的文件会保留。",
        "input_required"=>"需要人工输入或选择页面标签。请按提示完成后确认。",
        "unexpected_html"=>"下载链接返回了网页，已停止后续文件并保留已保存的部分。请在原页面检查是否需要登录或验证，再手动继续。",
        "app_required"=>"此作品需要在快手 App 中查看，任务已停止。请在快手 App 中打开原作品，查看是否允许保存。",
        "save_permission_unknown"=>"未确认作品提供可用的保存入口，已停止。请在快手查看原作品的保存选项。",
        "save_forbidden"=>"该作品明确不允许保存，已停止。",
        "unsupported_source"=>"请打开要保存的快手视频或图集，点“分享 → 复制链接”，再粘贴单条作品链接。",
        "work_unavailable"=>"该作品已删除、不可见或链接已失效。请在浏览器确认链接后再手动重试；程序不会自动重试。",
        "embedded_unsupported"=>"该帖子的视频来自卡片、外链或引用帖，当前版本还不支持。请打开视频所在的原始帖子，复制它的链接后重试。",
        "sensitive_content"=>"该帖子被标记为敏感内容。需要在专用浏览器登录 X，并在账号设置中允许显示敏感内容，然后手动重试。",
        "media_unsupported"=>"这些消息里是文件、语音或贴纸等，本程序只下载图片和视频；其余勾选项已处理。",
        "media_selection_changed"=>"作品的文件数量、类型或顺序不一致，已停止。已保存的文件会保留。请重新扫描并核对清单。",
        "work_unresolved"=>"没能在页面中解析出这条作品。请确认链接能在浏览器中正常打开，再手动重试。",
        "media_forbidden"=>"平台拒绝了媒体文件请求，已停止。可以稍后重试；如果持续出现，请把诊断报告发给维护者。",
        "source_tab_required"=>"尚未确认所选内容标签。请在专用浏览器选择对应的收藏或喜欢标签，内容出现后再继续。",
        "manual_wait_timeout"=>"等待页面处理已超时，本次扫描已停止。已保存的清单仍保留，请重新发起扫描。",
        "file_conflict"=>"目标位置已有不同文件，已保留原文件。请自行备份或移走冲突文件后，再手动继续。",
        "transfer_failed"=>"媒体传输或完整性检查失败，可手动继续补缺。",
        "disk_full"=>"磁盘可用空间不足，已停止任务。此前已保存的文件和检查点保留；最后一条进度可能未能写入。释放对应目录空间后，重新打开程序并手动继续。",
        "browser_not_installed"=>"未在系统标准安装位置找到 Microsoft Edge 或 Google Chrome。请为所有用户安装或修复其中一款浏览器，再手动重试。",
        "browser_closed"=>"专用浏览器已关闭或崩溃，本次操作已结束。请重新发起所需操作。",
        "source_changed"=>"页面来源、账号或标签发生变化，已停止采集。请重新确认来源后手动扫描。",
        "item_limit"=>"已达到所选扫描数量，请提高上限或缩小来源后重新扫描。",
        "scan_boundary"=>"已达到程序的有限扫描边界，请缩小来源或选择具体作品后重试。",
        "history_unproven"=>"已列出本次读到的内容，未确认清单完整。",
        "network_error"=>"网络连接失败，任务已停止。检查网络后手动重试。",
        "delivery_unsupported"=>"Telegram 选择了本程序尚未支持的验证码渠道，本次登录已停止。请先在官方客户端处理，勿反复请求验证码。",
        "qr_expired"=>"二维码已过期，请重新点击扫码登录。",
        "resend_unavailable"=>"本次重发条件不满足或次数已用完，登录已停止。请按服务器提供的渠道和等待时间处理。",
        "cancelled"=>"任务已停止，已保存的文件和检查点保留，继续需要手动操作。",
        "operation_failed"=>"操作未能完成。请检查链接、登录、目录权限和磁盘空间后手动重试。",
        "owned_temp_unconfirmed" or "owned_temp_limit"=>"有尚未确认归属的临时记录，已保留文件并停止操作。请检查程序私有目录 owned-temps 中的记录；不要直接删除媒体文件。",
        _=>"操作未能完成。请检查链接、登录、目录权限和磁盘空间后手动重试。"
    };
    public static string? SafeCode(string? code)=>KuaishouNavigationError(code)!=null || code is "xhs_share_redirect" or "xhs_share_wrong_page" or "xhs_share_timeout" or "xhs_share_network" or "xhs_access_denied" or "xhs_source_refresh" or "unexpected_html" or "app_required" or "save_permission_unknown" or "save_forbidden" or "unsupported_source" or "bridge_snapshot" or "bridge_refresh_required" or "bridge_restricted_media" or "bridge_account_mismatch" or "qr_expired" or "auth_required" or "identity_unverified" or "folder_unverified" or "folder_members_unavailable" or "challenge" or "rate_limited" or "work_unavailable" or "embedded_unsupported" or "sensitive_content" or "work_unresolved" or "media_selection_changed" or "media_unsupported" or "download_root_unavailable" or "media_forbidden" or "input_required" or "engine_limit" or "source_tab_required" or "manual_wait_timeout" or "file_conflict" or "transfer_failed" or "owned_temp_unconfirmed" or "owned_temp_limit" or "disk_full" or "browser_closed" or "browser_not_installed" or "source_changed" or "item_limit" or "scan_boundary" or "history_unproven" or "network_error" or "delivery_unsupported" or "resend_unavailable" or "cancelled" or "operation_failed" ? code : null;
}
