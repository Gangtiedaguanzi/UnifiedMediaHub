using System.Windows;
using System.Windows.Controls;
using UnifiedMediaHub.Core;

namespace UnifiedMediaHub.App;

public partial class MainWindow
{
    // Reviewing a source is local. No job, network access or profile launch until confirmation.
    (SourceRequest Source,string? ExistingJobId)? douyinReview;
    string? douyinWaitId;
    static bool IsDouyinList(SourceRequest? source)=>source is {Platform:"douyin",Kind:"profile" or "liked" or "saved"};
    bool DouyinAccountMatches(SourceRequest source)=>
        source.Kind=="profile"&&source.AccountId==null ||
        !string.IsNullOrWhiteSpace(source.AccountId)&&source.AccountId==services.Account("douyin")?.AccountId;
    void CheckDouyinAccount(SourceRequest source)
    {
        if(!DouyinAccountMatches(source))
            throw new InvalidOperationException("当前抖音账号与清单不一致。请在账号页核对原账号，或用当前账号新建清单。");
    }
    string DouyinScope(SourceRequest source)
    {
        var kind=UserText.Kind(source.Kind);
        if(source.Kind=="profile"&&Uri.TryCreate(source.Url,UriKind.Absolute,out var uri))
            kind+=" · "+uri.AbsolutePath.TrimEnd('/').Split('/').Last();
        if(source.AccountId is not {Length:>0} accountId)return kind+" · 未绑定账号";
        var account=services.Account("douyin");
        if(account==null||account.AccountId!=accountId)return kind+" · 账号不匹配";
        var suffix=accountId.Length>4?"（尾号 "+accountId[^4..]+"）":"";
        return kind+" · "+(string.IsNullOrWhiteSpace(account.DisplayName)?"已绑定账号":account.DisplayName)+suffix;
    }
    void ReviewDouyin(SourceRequest source,string? existingJobId=null)
    {
        RequireEnabled();
        if(services.Hub.AwaitingInput)throw new InvalidOperationException("请先处理或停止正在等待确认的任务。");
        CheckDouyinAccount(source);
        if(!SourceClassifier.TryClassify(source.Url,out var parsed,out _)||parsed is not {Platform:"douyin",Kind:"profile"})
            throw new InvalidOperationException("请使用抖音作者主页，或重新选择自己的收藏和喜欢。");
        var uri=new Uri(source.Url);
        var query=uri.Query.TrimStart('?').Split('&',StringSplitOptions.RemoveEmptyEntries)
            .Select(x=>x.Split('=',2)).ToLookup(x=>Uri.UnescapeDataString(x[0]),x=>x.Length==2?Uri.UnescapeDataString(x[1]):"");
        var tabs=query["showTab"].ToArray();
        if(source.Kind!="profile"&&Uri.UnescapeDataString(uri.AbsolutePath.TrimEnd('/').Split('/').Last())!=source.AccountId)
            throw new InvalidOperationException("清单主页与已绑定的账号不一致。请重新选择自己的收藏或喜欢。");
        if(query.Contains("showSubTab")||query.Contains("folder_id")||query.Contains("modal_id")||tabs.Length>1||
           tabs.Length==1&&tabs[0]!=(source.Kind switch{"liked"=>"like","saved"=>"favorite_collection",_=>"post"}))
            throw new InvalidOperationException("链接指向其他标签或收藏夹。请粘贴作者作品主页，或在“收藏和喜欢”中选择自己的清单。指定收藏夹可用 Edge 桥接。");
        if(existingJobId!=null)
        {
            if(source.Kind=="profile"){ShowSourceMode("paste");SourceUrl.Text=uri.GetLeftPart(UriPartial.Path);}
            else{ShowSourceMode("account");SourcePlatform.SelectedIndex=1;OwnKind.SelectedIndex=source.Kind=="saved"?0:1;}
        }
        bridgeHintForced=false;
        douyinReview=(source,existingJobId);
        Pages.SelectedIndex=0;
        RefreshSourcePanels();RefreshSelection();
    }
    void CancelDouyinReview()=>douyinReview=null;
    void OwnKind_Changed(object sender,SelectionChangedEventArgs e)
    {
        CancelDouyinReview();bridgeHintForced=false;RefreshSourcePanels();
    }
    void DouyinCancel_Click(object sender,RoutedEventArgs e)
    {
        CancelDouyinReview();RefreshSourcePanels();RefreshSelection();
    }
    void DouyinConfirm_Click(object sender,RoutedEventArgs e)=>Start(async()=>
    {
        RequireEnabled();
        if(douyinReview is not {} pending||services.Hub.AwaitingInput)
            throw new InvalidOperationException("清单范围已改变，请重新核对来源。");
        CancelDouyinReview();RefreshSourcePanels();
        CheckDouyinAccount(pending.Source);
        if(pending.ExistingJobId is not string id){await StartNewScan(pending.Source);return;}
        var source=services.Repository.GetJob(id)?.Source;
        if(id!=currentJobId||source==null||source.Platform!=pending.Source.Platform||source.Kind!=pending.Source.Kind||
           source.AccountId!=pending.Source.AccountId||source.Url!=pending.Source.Url||
           services.Hub.ActiveJobId==id||services.Hub.QueueSnapshot.Any(q=>q.JobId==id))
            throw new InvalidOperationException("原任务已改变。请重新打开历史记录核对清单。");
        services.Previews.Enable();services.Previews.EnablePlatform("douyin");
        services.Repository.SetScanLimit(id,services.Settings.MaxScanItems);
        await services.Hub.Submit(id,"scan");Refresh();
    });

    bool IsDouyinWait(string? id)=>id!=null&&services.Hub.ActiveJobId==id&&services.Hub.AwaitingInput&&
        platformActions.TryGetValue("douyin",out var action)&&action.JobId==id&&
        action.Event is {Type:"needs_action",Code:"source_tab_required",AwaitingInput:true};
    void RefreshDouyinReview()
    {
        if(DouyinReview==null||DouyinContinueButton==null||DouyinReviewText==null)return;
        douyinWaitId=IsDouyinWait(currentJobId)?currentJobId:null;
        var waiting=douyinWaitId==null?null:services.Repository.GetJob(douyinWaitId)?.Source;
        if(waiting!=null||!services.Hub.Enabled||douyinReview is {} pending&&!DouyinAccountMatches(pending.Source))
            CancelDouyinReview();
        DouyinReview.Visibility=waiting!=null||douyinReview!=null?Visibility.Visible:Visibility.Collapsed;
        DouyinContinueButton.Visibility=waiting!=null?Visibility.Visible:Visibility.Collapsed;
        DouyinContinueButton.IsEnabled=waiting!=null&&DouyinAccountMatches(waiting);
        DouyinConfirmButton.Visibility=DouyinCancelButton.Visibility=douyinReview!=null?Visibility.Visible:Visibility.Collapsed;
        if(waiting!=null)DouyinReviewText.Text=DouyinContinueButton.IsEnabled
            ?DouyinPrompt(waiting)
            :"账号已更换。请停止本次扫描，回到账号页核对原账号。";
        else if(douyinReview is {} review)DouyinReviewText.Text="抖音 · "+DouyinScope(review.Source)+
            (review.ExistingJobId==null?"":" · 重新扫描")+"。确认后打开专用浏览器，只读取清单。勾选下载时再解析作品。";
    }
    string DouyinPrompt(SourceRequest source)=>DouyinScope(source)+"。请在专用浏览器选中“"+
        (source.Kind switch{"profile"=>"作品","liked"=>"喜欢",_=>"收藏"})+"”，看到对应清单后继续。";
    Task ContinueDouyinAsync(string? id)
    {
        if(id==null||!IsDouyinWait(id)||services.Repository.GetJob(id)?.Source is not {} source||!IsDouyinList(source))
            throw new InvalidOperationException("本次清单确认已结束，请核对当前任务。");
        CheckDouyinAccount(source);
        DouyinContinueButton.IsEnabled=false;ContinueButton.IsEnabled=false;
        return services.Hub.SendControlAsync(new{command="continue"},expectedJobId:id);
    }
    void DouyinContinue_Click(object sender,RoutedEventArgs e)=>Start(()=>ContinueDouyinAsync(douyinWaitId));
}
