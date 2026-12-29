using System.Security.Cryptography;
using UnifiedMediaHub.Core;
using Xunit;

namespace UnifiedMediaHub.Tests;

public sealed class DouyinListIntegrationTests : IDisposable
{
    readonly string root = Path.Combine(Path.GetTempPath(), "umh-dy-list-" + Guid.NewGuid().ToString("N"));
    readonly HubRepository repo;

    public DouyinListIntegrationTests()
    {
        Directory.CreateDirectory(root);
        repo = new(Path.Combine(root, "hub.db"));
        repo.Initialize();
    }

    public void Dispose() { repo.Dispose(); Directory.Delete(root, true); }

    HubJob Job(string kind) => repo.CreateJob(new()
    {
        Platform = "douyin", Kind = kind, Url = "https://www.douyin.com/user/fixture",
        AccountId = kind is "liked" or "saved" ? "fixture" : null
    }, root);

    HubCoordinator Make(FixtureRunner runner) => new(repo, runner, new() { DataRoot = root, DownloadRoot = root }, 1);

    static ContentItem Item(string id, params int[] indexes) => new()
    {
        Platform = "douyin", ContentId = id, Key = "douyin:" + id, SourceUrl = "https://www.douyin.com/note/" + id,
        MediaResolved = indexes.Length > 0, Media = indexes.Select(i => new MediaAsset { Index = i, Kind = "image" }).ToList()
    };

    DownloadReceipt Saved(string id, int index)
    {
        byte[] bytes = [1, 2, (byte)index];
        var file = Path.Combine(root, $"{id}-{index}.jpg");
        File.WriteAllBytes(file, bytes);
        return new() { ContentKey = "douyin:" + id, MediaIndex = index, Status = "completed",
            FilePath = file, Bytes = bytes.Length, Sha256 = Convert.ToHexString(SHA256.HashData(bytes)) };
    }

    [Fact]
    public async Task ContinueForAnOlderTaskCannotConsumeTheCurrentPrompt()
    {
        var stale = Job("saved");
        var current = Job("liked");
        var waiting = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var runner = new FixtureRunner(async (request, emit, token) =>
        {
            await emit(new() { Type = "needs_action", Code = "source_tab_required", AwaitingInput = true });
            waiting.SetResult();
            await resume.Task.WaitAsync(token);
            await emit(new() { Type = "complete", Status = "completed", Completeness = "partial" });
        });
        await using var hub = Make(runner);
        hub.Enable();
        var scan = hub.Submit(current.Id, "scan");
        await waiting.Task.WaitAsync(TimeSpan.FromSeconds(5));
        var control = new { command = "continue" };
        await Assert.ThrowsAsync<InvalidOperationException>(() => hub.SendControlAsync(control, expectedJobId: stale.Id));
        Assert.True(hub.AwaitingInput);
        await hub.SendControlAsync(control, expectedJobId: current.Id);
        Assert.False(hub.AwaitingInput);
        resume.SetResult();
        await scan;
    }

    [Fact]
    public async Task AReceiptWithoutAResolvedDetailCannotMarkAListCardSaved()
    {
        var job = Job("profile");
        repo.UpsertItems(job.Id, [Item("101")]);
        var runner = new FixtureRunner(async (_, emit, _) =>
        {
            await emit(new() { Type = "receipt", Receipt = Saved("101", 1) });
            await emit(new() { Type = "complete", Status = "completed", Completeness = "unknown" });
        });
        await using var hub = Make(runner);
        hub.Enable();
        await hub.Submit(job.Id, "download");
        Assert.Empty(repo.ListReceipts(job.Id));
        Assert.NotEqual("completed", repo.GetJob(job.Id)!.Status);
    }

    [Theory]
    [InlineData("profile", "bridge")]
    [InlineData("liked", "saved")]
    [InlineData("saved", "profile")]
    public async Task ANewListCannotInheritAnotherTasksResolvedSelection(string kind, string otherKind)
    {
        var other = Job(otherKind);
        repo.UpsertItems(other.Id, [Item("101", 1)]);
        repo.RecordReceipt(other.Id, Saved("101", 1));
        var job = Job(kind);
        repo.UpsertItems(job.Id, [Item("101")]);
        var item = Assert.Single(repo.ListItems(job.Id));
        Assert.False(item.MediaResolved);
        Assert.Empty(item.Media);
        var runner = new FixtureRunner();
        await using var hub = Make(runner);
        hub.Enable();
        await hub.Submit(job.Id, "download");
        var selected = Assert.Single(Assert.Single(runner.Requests).Items!);
        Assert.False(selected.MediaResolved);
        Assert.Empty(repo.ListReceipts(job.Id));
    }

    [Theory]
    [InlineData("liked", "saved")]
    [InlineData("saved", "liked")]
    public async Task GalleryUpgradeChangesOneTaskRouteWithoutResettingSelection(string kind, string otherKind)
    {
        var job = Job(kind);
        var other = Job(otherKind);
        var preview = Item("101");
        preview.SourceUrl = "https://www.douyin.com/video/101";
        repo.UpsertItems(other.Id, [preview]);
        repo.UpsertItems(job.Id, [preview]);
        repo.SetSelected(job.Id, preview.Key, false);
        var gallery = Item("101");
        repo.UpsertItems(job.Id, [gallery]);
        var row = Assert.Single(repo.ListItems(job.Id));
        Assert.False(row.Selected);
        Assert.False(row.MediaResolved);
        Assert.Empty(row.Media);
        Assert.Equal(gallery.SourceUrl, row.SourceUrl);
        Assert.Equal(preview.SourceUrl, Assert.Single(repo.ListItems(other.Id)).SourceUrl);
        repo.SetSelected(job.Id, preview.Key, true);
        var runner = new FixtureRunner();
        await using var hub = Make(runner);
        hub.Enable();
        await hub.Submit(job.Id, "download");
        var sent = Assert.Single(Assert.Single(runner.Requests).Items!);
        Assert.Equal(gallery.SourceUrl, sent.SourceUrl);
        Assert.Empty(sent.Media);
    }

    [Fact]
    public async Task AVideoReceiptCannotReplaceAnImageAtTheSameIndex()
    {
        var old = Job("bridge");
        var video = Item("101", 1);
        video.Media[0].Kind = "video";
        repo.UpsertItems(old.Id, [video]);
        repo.RecordReceipt(old.Id, Saved("101", 1));
        var current = Job("profile");
        repo.UpsertItems(current.Id, [Item("101", 1)]);
        var runner = new FixtureRunner();
        await using var hub = Make(runner);
        hub.Enable();
        await hub.Submit(current.Id, "download");
        var selected = Assert.Single(Assert.Single(runner.Requests).Items!);
        Assert.Null(Assert.Single(selected.Media).ReuseFrom);
        Assert.Equal("video", Assert.Single(repo.ListLatestReceipts(old.Id)).MediaKind);
        Assert.Equal("failed", Assert.Single(repo.ListLatestReceipts(current.Id)).Status);
    }
}
