using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;

namespace UnifiedMediaHub.App;

// A fixture worker and an isolated database exercise the same WPF commands as a real scan.
internal static class DouyinSourceHarness
{
    internal static async Task RunAsync(MainWindow window,AppServices services,string output)
    {
        static void Check(bool ok,string message){if(!ok)throw new InvalidOperationException(message);}
        static async Task Wait(Func<bool> ready)
        {
            var deadline=DateTime.UtcNow.AddSeconds(10);
            while(!ready()){if(DateTime.UtcNow>=deadline)throw new TimeoutException("Douyin fixture did not settle.");await Task.Delay(40);}
        }
        Button ButtonNamed(string name)=>window.FindName(name) as Button??throw new InvalidOperationException("Missing command "+name);
        Task Click(Button button){button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));return window.LastAction;}
        var fixture=services.Fixture!;fixture.ScanCount=2;fixture.ScanActionMode="douyin";
        await Click(window.MasterButton);
        window.SourceMode.SelectedIndex=1;window.SourcePlatform.SelectedIndex=1;
        await Task.Delay(400);
        Check(window.OwnKindRow.IsVisible&&window.SourceLoginButton.IsVisible&&window.BridgeHint.IsVisible,"Dedicated list selector, login or optional bridge entry is inaccessible.");
        Check(!window.XhsFolderEntry.IsVisible&&fixture.Requests==0,"Selecting Douyin opened a folder or started work.");
        var own=ButtonNamed("OwnScanButton");var confirm=ButtonNamed("DouyinConfirmButton");var resume=ButtonNamed("DouyinContinueButton");
        await Click(own);
        Check(!confirm.IsVisible&&fixture.Requests==0,"An unbound private account was accepted.");
        services.Accounts.Add(new(){Platform="douyin",AccountId="fixtureAccount",DisplayName="离线样本"});
        await Click(own);
        Check(confirm.IsVisible&&fixture.Requests==0,"No explicit source review before opening browser.");
        window.OwnKind.SelectedIndex=1;
        Check(!confirm.IsVisible,"Switching list left a stale confirmation.");
        await Click(confirm);
        Check(fixture.Requests==0,"A stale confirmation submitted a scan.");
        async Task<string> Scan(Button start,string kind)
        {
            var previous=fixture.Requests;var continued=fixture.Continues;
            await Click(start);
            Check(confirm.IsVisible&&fixture.Requests==previous,"Scan started without a source review.");
            var running=Click(confirm);
            await Wait(()=>resume.IsVisible&&resume.IsEnabled&&services.Hub.AwaitingInput);
            var id=services.Hub.ActiveJobId!;
            var source=services.Repository.GetJob(id)!.Source;
            Check(source.Kind==kind&&source.Platform=="douyin"&&source.AccountId==(kind=="profile"?null:"fixtureAccount"),"Confirmed scope changed.");
            if(kind!="profile")Check(new Uri(source.Url).Query=="?showTab="+(kind=="saved"?"favorite_collection":"like"),"Explicit list tab was lost.");
            Check(fixture.Requests==previous+1&&fixture.Continues==continued&&!window.DownloadButton.IsEnabled,"Source wait was bypassed.");
            await Click(resume);await running;
            await Wait(()=>!resume.IsVisible&&window.Rows.Count==2);
            Check(fixture.Continues==continued+1&&services.Repository.GetJob(id) is {Status:"completed",Completeness:"partial"},"Source wait or scan completeness was lost.");
            Check(window.Rows.All(row=>!row.Item.MediaResolved)&&fixture.Transfers==0,"List scan started resolving or transferring.");
            return id;
        }
        await Scan(own,"liked");
        window.OwnKind.SelectedIndex=0;
        var saved=await Scan(own,"saved");
        window.SourceMode.SelectedIndex=0;
        window.SourceUrl.Text="https://www.douyin.com/user/fixtureAuthor";
        await Click(window.ScanButton);window.SourceUrl.Text+="2";
        Check(!confirm.IsVisible&&fixture.Requests==2,"Editing a profile left a stale review.");
        var profile=await Scan(window.ScanButton,"profile");
        Check(services.Repository.GetJob(profile)!.Source.Url.EndsWith("fixtureAuthor2")&&services.Bridge==null,"Profile misrouted or silently used bridge.");

        window.Pages.SelectedIndex=2;
        window.HistoryGrid.SelectedItem=window.HistoryGrid.Items.Cast<HistoryRow>().Single(row=>row.Job.Id==saved);
        await Click(window.RescanButton);
        Check(fixture.Requests==3,"Rescan bypassed source review.");
        // Switching back from History attaches the content presenter on the next layout pass.
        await window.Dispatcher.InvokeAsync(()=>window.UpdateLayout(),System.Windows.Threading.DispatcherPriority.ContextIdle);
        Check(confirm.IsVisible&&fixture.Requests==3,$"Rescan review missing. Page {window.Pages.SelectedIndex}, button {confirm.Visibility}, requests {fixture.Requests}.");
        await Click(ButtonNamed("DouyinCancelButton"));
        await Wait(()=>window.Rows.Count==2);
        await Click(window.SelectNoneButton);window.Rows[1].Selected=true;var key=window.Rows[1].Item.Key;
        services.Accounts.Single(a=>a.Platform=="douyin").AccountId="otherAccount";
        await Click(window.DownloadButton);
        Check(fixture.Requests==3,"Wrong account started downloading an old selection.");
        services.Accounts.Single(a=>a.Platform=="douyin").AccountId="fixtureAccount";
        await Wait(()=>window.DownloadButton.IsEnabled);
        await Click(window.DownloadButton);
        var receipts=services.Repository.ListLatestReceipts(saved);
        Check(receipts.Count==2&&receipts.All(r=>r.ContentKey==key&&r.Status=="completed")&&fixture.Transfers==2,"Selected item did not save exactly its two files.");
        await Click(window.DownloadButton);
        Check(fixture.Transfers==2&&fixture.Requests==4,"Verified media were transferred again.");
        await Click(window.MasterButton);
        File.WriteAllText(Path.Combine(output,"douyin-source-result.json"),JsonSerializer.Serialize(new{status="PASS",synthetic=true,scans=fixture.Continues,files=fixture.Transfers,explicitReview=true,accountCheck=true}));
    }
}
