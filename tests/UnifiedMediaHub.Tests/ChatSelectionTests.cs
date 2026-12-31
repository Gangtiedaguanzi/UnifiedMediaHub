using UnifiedMediaHub.Core;
using Xunit;
namespace UnifiedMediaHub.Tests;
public sealed class ChatSelectionTests
{
    [Theory]
    [InlineData("https://t.me/fixture?topic=23","topic",null)]
    [InlineData("https://t.me/c/123?thread=23","topic",null)]
    [InlineData("https://t.me/fixture/45?topic=23","single","45")]
    [InlineData("https://t.me/fixture/23/45?thread=23","single","45")]
    public void ScopeAndMessageAgreeWithTheTelegramSelector(string url,string kind,string? message)
    {
        Assert.True(SourceClassifier.TryClassify(url,out var source,out _));
        Assert.Equal(kind,source!.Kind);
        Assert.Equal("23",source.TopicId);
        Assert.Equal(message,source.MessageId);
    }
    [Theory]
    [InlineData("https://t.me/fixture?topic=")]
    [InlineData("https://t.me/fixture?thread")]
    [InlineData("https://t.me/fixture?thread=7&thread=8")]
    [InlineData("https://t.me/fixture?topic=7&%74hread=8")]
    [InlineData("https://t.me/c/123/23/45?topic=24")]
    [InlineData("https://t.me/fixture?thread=0")]
    [InlineData("https://t.me/fixture?topic=2147483648")]
    public void AmbiguousTopicCannotBecomeAChatScan(string url)
    {
        Assert.False(SourceClassifier.TryClassify(url,out var source,out _));
        Assert.Null(source);
    }
    [Fact]
    public void TypedChatSelectionKeepsDirectMessageAndTopicIntent()
    {
        SourceClassifier.TryClassify("https://t.me/c/123/7/42",out var original,out _);
        var source=ChatSources.Select(new(){Id="channel_123",Title="Channel"},null,"login",original);
        Assert.Equal("channel_123",source.ChatId);Assert.Equal("42",source.MessageId);Assert.Equal("7",source.TopicId);Assert.Equal("single",source.Kind);Assert.Equal("login",source.AccountId);
    }
    [Fact]
    public void OtherChatCannotSilentlyRetargetDirectMessage()
    {
        SourceClassifier.TryClassify("https://t.me/alice/42",out var original,out _);
        Assert.Throws<InvalidOperationException>(()=>ChatSources.Select(new(){Id="chat_123",Username="bob"},null,null,original));
        var source=ChatSources.Select(new(){Id="channel_321",Username="alice"},null,null,original);Assert.Equal("42",source.MessageId);
    }
    [Fact]
    public void NewBasicChatHasTypedIdentityWithoutFakePrivateChannelUrl()
    {var source=ChatSources.Select(new(){Id="chat_123",Title="Group"},"7",null);Assert.Equal("https://t.me/",source.Url);Assert.Equal("chat_123",source.ChatId);Assert.Equal("topic",source.Kind);}
}
