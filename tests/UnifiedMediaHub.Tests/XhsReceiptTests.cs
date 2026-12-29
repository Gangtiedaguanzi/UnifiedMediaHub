using System.Security.Cryptography;
using System.Text.Json;
using UnifiedMediaHub.Core;
using Xunit;

namespace UnifiedMediaHub.Tests;

public sealed class XhsReceiptTests : IDisposable
{
    const string Key = "xiaohongshu:synthetic";
    readonly string root = Path.Combine(Path.GetTempPath(), "umh-xhs-receipts", Guid.NewGuid().ToString("N"));
    readonly HubRepository repo;
    readonly string jobId;

    public XhsReceiptTests()
    {
        repo = Open();
        jobId = NewJob().Id;
    }

    HubRepository Open()
    {
        var result = new HubRepository(Path.Combine(root, "hub.db"));
        result.Initialize();
        return result;
    }

    HubJob NewJob(string category = "") => repo.CreateJob(new() { Platform = "xiaohongshu", Kind = "single" }, root, category);

    static ContentItem Item(params string[] kinds) => new()
    {
        Key = Key, Platform = "xiaohongshu", ContentId = "synthetic", MediaResolved = true,
        Media = kinds.Select((kind, index) => new MediaAsset
        {
            Index = index + 1, Kind = kind, Url = "https://example.invalid/asset",
            Extension = kind == "video" ? "mp4" : "jpg", Width = 100, Height = 40, ExpectedBytes = 4
        }).ToList()
    };

    DownloadReceipt Proof(string name, string? kind = null, int index = 1)
    {
        byte[] bytes = [13, 25, 42, 97];
        var file = Path.Combine(root, name);
        File.WriteAllBytes(file, bytes);
        return new() {ContentKey = Key, MediaIndex = index, MediaKind = kind, Status = "completed",
            Bytes = bytes.Length, Sha256 = Convert.ToHexString(SHA256.HashData(bytes)), FilePath = file};
    }

    [Theory]
    [InlineData("image", "video")]
    [InlineData("video", "image")]
    public void ChangingKindNeverInheritsMetadataOrResolvedState(string oldKind, string newKind)
    {
        repo.UpsertItems(jobId, [Item(oldKind, "video")]);
        var partial = Item(newKind);
        partial.MediaResolved = false;
        partial.Media = [new() {Index = 1, Kind = newKind}];
        repo.UpsertItems(jobId, [partial]);
        var current = Assert.Single(repo.ListItems(jobId));
        Assert.False(current.MediaResolved);
        var slot = Assert.Single(current.Media);
        Assert.Equal(newKind, slot.Kind);
        Assert.Null(slot.Url);
        Assert.Empty(slot.Extension);
        Assert.Null(slot.Width);
        Assert.Null(slot.Height);
        Assert.Null(slot.ExpectedBytes);
    }

    [Fact]
    public void CompleteReplacementDropsObsoleteSlotsButPendingSubsetDoesNot()
    {
        repo.UpsertItems(jobId, [Item("image", "video")]);
        repo.UpsertItems(jobId, [Item("image")]);
        Assert.Equal(2, Assert.Single(repo.ListItems(jobId)).Media.Count);
        repo.UpsertItems(jobId, [Item("video")]);
        var slot = Assert.Single(Assert.Single(repo.ListItems(jobId)).Media);
        Assert.Equal("video", slot.Kind);
    }

    [Fact]
    public void LocalKindSurvivesReopenButCannotCrossTheWorkerBoundary()
    {
        repo.UpsertItems(jobId, [Item("image")]);
        var proof = Proof("local.mp4");
        repo.RecordReceipt(jobId, proof);
        using var db = Open();
        var stored = Assert.Single(db.ListReceipts(jobId));
        Assert.Equal("image", stored.MediaKind);
        Assert.Equal("image", Assert.Single(db.FindDigestCandidates(proof.Sha256, proof.Bytes)).MediaKind);
        Assert.Equal("image", Assert.Single(db.ListLatestReceipts(jobId)).MediaKind);
        Assert.Equal("image", db.FindVerifiedReceipt(Key, 1)?.MediaKind);
        Assert.DoesNotContain("mediaKind", JsonSerializer.Serialize(stored, HubJson.Options));
        Assert.Null(JsonSerializer.Deserialize<DownloadReceipt>("{\"mediaKind\":\"video\"}", HubJson.Options)!.MediaKind);
    }

    [Fact]
    public void LegacyProofIsNotRetaggedFromFutureScans()
    {
        repo.RecordReceipt(jobId, Proof("legacy.jpg"));
        repo.UpsertItems(jobId, [Item("image")]);
        Assert.Null(Assert.Single(repo.ListReceipts(jobId)).MediaKind);
        Assert.Null(repo.FindVerifiedReceipt(Key, 1));
        Assert.Empty(repo.ListLatestReceipts(jobId));
        Assert.Equal(1, ResultSummary.From(repo.ListItems(jobId), repo.ListReceipts(jobId)).Pending);
    }

    [Fact]
    public void StaleAndRemovedSlotsAreExcludedBeforeRankingAndCounting()
    {
        repo.UpsertItems(jobId, [Item("image", "video")]);
        var image = Proof("original.jpg", "image");
        repo.RecordReceipt(jobId, image);
        repo.RecordReceipt(jobId, Proof("old-video.mp4", "video", 2));
        var other = NewJob();
        repo.UpsertItems(other.Id, [Item("video")]);
        Assert.Empty(repo.ListLatestReceipts(jobId));
        Assert.Null(repo.FindVerifiedReceipt(Key, 1));
        var summary = ResultSummary.From(repo.ListItems(jobId), repo.ListReceipts(jobId));
        Assert.Equal((0, 0, 1), (summary.Completed, summary.Skipped, summary.Pending));
        repo.RecordReceipt(jobId, Proof("new.mp4", "video"));
        Assert.Equal(1, ResultSummary.From(repo.ListItems(jobId), repo.ListLatestReceipts(jobId)).Completed);
        repo.UpsertItems(other.Id, [Item("image")]);
        Assert.Equal(image.FilePath, Assert.Single(repo.ListLatestReceipts(jobId)).FilePath);
        Assert.Equal(image.FilePath, repo.FindVerifiedReceipt(Key, 1)?.FilePath);
    }

    [Fact]
    public void FailureBelongsOnlyToItsOriginalKind()
    {
        repo.UpsertItems(jobId, [Item("image")]);
        repo.RecordReceipt(jobId, new() {ContentKey = Key, MediaIndex = 1, MediaKind = "image", Status = "failed"});
        Assert.Equal(1, ResultSummary.From(repo.ListItems(jobId), repo.ListLatestReceipts(jobId)).Failed);
        repo.UpsertItems(jobId, [Item("video")]);
        Assert.Empty(repo.ListLatestReceipts(jobId));
        Assert.Equal(1, ResultSummary.From(repo.ListItems(jobId), repo.ListReceipts(jobId)).Pending);
    }

    [Fact]
    public void OtherPlatformsKeepTheirExistingIndexOnlySummary()
    {
        var item = Item("image");
        item.Key = "x:synthetic";
        item.Platform = "x";
        var receipt = Proof("other.jpg", "image");
        receipt.ContentKey = item.Key;
        Assert.Equal(1, ResultSummary.From([item], [receipt]).Completed);
    }

    [Theory]
    [InlineData("image", "video", "")]
    [InlineData("video", "image", "new-category")]
    [InlineData(null, "image", "")]
    [InlineData("image", "image", "")]
    public async Task CoordinatorOnlyReusesAnIntactMatchingKind(string? previous, string current, string category)
    {
        var proof = Proof("existing.jpg", previous);
        if (previous != null) repo.UpsertItems(jobId, [Item(previous)]);
        repo.RecordReceipt(jobId, proof);
        var next = NewJob(category);
        repo.UpsertItems(next.Id, [Item(current)]);
        var runner = new FixtureRunner();
        await using var hub = new HubCoordinator(repo, runner, new()
        {
            DataRoot = root, DownloadRoot = root, EngineRoot = root, BrowserExecutable = Path.Combine(root, "browser.exe")
        });
        hub.Enable();
        await hub.Submit(next.Id, "download");
        if (previous == current)
        {
            Assert.Empty(runner.Requests);
            Assert.Equal("skipped", Assert.Single(repo.ListLatestReceipts(next.Id)).Status);
        }
        else
        {
            var asset = Assert.Single(Assert.Single(Assert.Single(runner.Requests).Items!).Media);
            Assert.Equal(current, asset.Kind);
            Assert.Null(asset.ReuseFrom);
            Assert.Equal("failed", Assert.Single(repo.ListLatestReceipts(next.Id)).Status);
        }
        Assert.Equal(new byte[] {13, 25, 42, 97}, await File.ReadAllBytesAsync(proof.FilePath));
    }

    public void Dispose()
    {
        repo.Dispose();
        Directory.Delete(root, recursive: true);
    }
}
