using System.Windows;using System.Windows.Controls;using UnifiedMediaHub.Core;
namespace UnifiedMediaHub.App;
public partial class MainWindow
{
 bool bridgeInitializing=true,bridgeTokenVisible;int bridgeInstallIndex;
 static readonly string[] BridgeSteps=["第1步：在 Edge 的扩展商店中安装或打开 Tampermonkey。","第2步：在管理器打开总开关和上面的 Edge 桥接开关。","第3步：点“安装或更新脚本”，在 Edge 打开的 Tampermonkey 页面点“安装”。以后有新版本，Tampermonkey 会自己更新；也可以再点一次这个按钮。","第4步：确认脚本已启用并刷新抖音页；不要额外开启 DOM 沙箱设置。","第5步：在抖音主页点击桥接按钮，再点“配置配对”，填写端口和令牌。","第6步：读取当前列表，默认先用20条，再手动点击“发送”。超过 1000 条时，发送后点“继续加载”再发送下一批，会合并到同一个清单。","第7步：回到管理器检查清单，勾选作品后点击下载。"];
 void InitializeBridge(){BridgePort.Text=services.Settings.EdgeBridgePort.ToString();BridgeEnabledBox.IsChecked=services.Settings.EdgeBridgeEnabled;services.BridgeImporter=ImportBridgeOnUi;bridgeInitializing=false;RefreshBridgeUi();}
 void ShowBridgeHint(){CancelDouyinReview();Pages.SelectedIndex=0;bridgeHintForced=true;RefreshSourcePanels();StatusLine.Text="这是 Edge 桥接清单。请在原页面重新发送，或从工作台另建专用浏览器清单。";}
 void BridgeSettings_Click(object sender,RoutedEventArgs e){Pages.SelectedIndex=3;EdgeBridgeSettings.BringIntoView();}
 void BridgeEnabled_Changed(object sender,RoutedEventArgs e){if(!bridgeInitializing)ApplyBridge();}
 void BridgeApply_Click(object sender,RoutedEventArgs e)=>ApplyBridge();
 void ApplyBridge()=>Start(async()=>{if(!int.TryParse(BridgePort.Text,out var port))throw new InvalidOperationException("请输入有效端口。");await services.ConfigureBridgeAsync(BridgeEnabledBox.IsChecked==true,port);RefreshBridgeUi();});
 void BridgeCopy_Click(object sender,RoutedEventArgs e)=>Start(()=>{if(services.Pairing==null)throw new InvalidOperationException("请先开启总开关和桥接开关。");Clipboard.SetText(services.Pairing.Token);StatusLine.Text="已复制配对令牌，请只粘贴到桥接脚本。";return Task.CompletedTask;});
 void BridgeShow_Click(object sender,RoutedEventArgs e)=>Start(()=>{if(services.Pairing==null)throw new InvalidOperationException("请先开启总开关和桥接开关。");bridgeTokenVisible=!bridgeTokenVisible;RefreshBridgeUi();return Task.CompletedTask;});
 void BridgeRegenerate_Click(object sender,RoutedEventArgs e)=>Start(()=>{if(services.Pairing==null)throw new InvalidOperationException("请先开启总开关和桥接开关。");services.Pairing.Regenerate();bridgeTokenVisible=false;RefreshBridgeUi();StatusLine.Text="配对令牌已重新生成，旧令牌立即失效；请手动更新脚本配置。";return Task.CompletedTask;});
 // Opens the userscript this app ships, served on the bridge port; Tampermonkey offers to install or update it.
 void BridgeInstallScript_Click(object sender,RoutedEventArgs e)=>Start(()=>{if(services.Bridge?.Enabled!=true)throw new InvalidOperationException("请先打开总开关，并开启 Edge 桥接。");var url=BridgeUserScript.InstallUrl(services.Bridge.Port);Clipboard.SetText(url);try{System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("microsoft-edge:"+url){UseShellExecute=true})?.Dispose();}catch(Exception ex)when(ex is System.ComponentModel.Win32Exception or InvalidOperationException){throw new InvalidOperationException("没能打开 Edge。安装地址已复制，请粘贴到装了 Tampermonkey 的浏览器地址栏打开。");}StatusLine.Text=$"已在 Edge 打开桥接脚本（版本 {BridgeUserScript.Version}）。在 Tampermonkey 页面点“安装”或“更新”，再刷新抖音页。地址也已复制，用别的浏览器时粘贴到它的地址栏。";return Task.CompletedTask;});
 void BridgeInstructions_Click(object sender,RoutedEventArgs e){bridgeInstallIndex=0;BridgeInstallStep.Text=BridgeSteps[0];BridgeNextStep.Visibility=Visibility.Visible;BridgeNextStep.IsEnabled=true;}
 void BridgeNext_Click(object sender,RoutedEventArgs e){if(bridgeInstallIndex+1<BridgeSteps.Length)BridgeInstallStep.Text=BridgeSteps[++bridgeInstallIndex];BridgeNextStep.IsEnabled=bridgeInstallIndex+1<BridgeSteps.Length;}
 void RefreshBridgeUi(){if(BridgeHint==null||bridgeInitializing)return;RefreshSourcePanels();BridgeStatus.Text=services.Bridge?.Enabled==true?$"桥接已开启：localhost:{services.Bridge.Port}（仅本机）":services.Settings.EdgeBridgeEnabled?"桥接未监听；请开启总开关，或检查端口错误提示。":"桥接已关闭，不监听端口。";if(!services.Hub.Enabled||services.Bridge?.Enabled!=true)bridgeTokenVisible=false;BridgeToken.Text=services.Pairing==null?"开启总开关和桥接后生成令牌":bridgeTokenVisible?services.Pairing.Token:new string('●',43);BridgeShowButton.Content=bridgeTokenVisible?"隐藏":"显示";var job=currentJobId==null?null:services.Repository.GetJob(currentJobId);var info=job?.Source.Kind=="bridge"?job.Source.Bridge:null;BridgeReviewPanel.Visibility=info is {ConfirmationRequired:true,Confirmed:false}?Visibility.Visible:Visibility.Collapsed;if(info!=null)SourceLabel.Text=$"来自 Edge 桥接 · {info.ViewerName} · {UserText.Kind(info.ListKind)}{(info.FolderTitle is {} folderTitle?" · "+folderTitle:"")} · {info.ItemCount} 条";}
 Task<BridgeImportResult> ImportBridgeOnUi(BridgePayload payload,CancellationToken ct)=>Dispatcher.InvokeAsync(async()=>{
  ct.ThrowIfCancellationRequested();if(!services.Hub.Enabled)throw new BridgeRequestException("disabled");if(services.Hub.ActiveCount>0||services.Hub.PendingCount>0)throw new BridgeRequestException("busy");services.Previews.Enable();services.Previews.EnablePlatform("douyin");
  // The next batch of the open list (same Douyin page, sent soon after) joins it, so a long list stays one list and one folder.
  var open=currentJobId==null?null:services.Repository.GetJob(currentJobId);var joined=BridgeImports.Continues(open,payload,DateTimeOffset.UtcNow);HubJob job;
  if(joined)job=open!;else{var source=BridgeImports.Source(payload,services.Account("douyin")?.AccountId);job=services.Repository.CreateJob(source,services.Settings.DownloadRoot,NewCategory());currentJobId=job.Id;}
  CancelDouyinReview();Rows.Clear();Pages.SelectedIndex=0;dirty=true;
  try{await services.Hub.ImportBridgeAsync(job.Id,payload.Value).WaitAsync(ct);ct.ThrowIfCancellationRequested();}catch(OperationCanceledException){await services.Hub.StopJobAsync(job.Id);throw;}
  var finished=services.Repository.GetJob(job.Id);if(finished?.Status is "failed" or "paused"){Refresh();RefreshBridgeUi();throw new InvalidOperationException("桥接导入未完成。");}
  // Rebuild the rows once the batch is in, so a joined list reads in one order instead of old rows then new ones.
  var total=services.Repository.ListItems(job.Id).Count;
  if(finished!=null)BridgeImports.RecordBatch(services.Repository,finished,payload,total,joined);
  if(joined)Rows.Clear();
  Refresh();RefreshBridgeUi();return new BridgeImportResult(job.Id,joined?payload.Count:total);
 }).Task.Unwrap();
 void BridgeConfirm_Click(object sender,RoutedEventArgs e)=>Start(()=>{if(currentJobId==null)throw new InvalidOperationException("请先选择桥接清单。");services.Repository.ReviewBridgeAccount(currentJobId,services.Account("douyin")?.AccountId);services.Repository.ConfirmBridge(currentJobId);services.Repository.UpdateJob(currentJobId,"completed",UserText.Error("bridge_snapshot"),reasonCode:"bridge_snapshot");Refresh();RefreshBridgeUi();return Task.CompletedTask;});
}
