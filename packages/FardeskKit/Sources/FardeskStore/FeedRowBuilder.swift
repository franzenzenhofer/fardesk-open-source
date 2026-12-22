/// The one serial background builder of feed rows: `FeedItems.make` off the main thread, markdown parsed through the
/// shared `MarkdownCache`.
public actor FeedRowBuilder {
    let cache: MarkdownCache
    let parse: @Sendable (String) -> [ParsedMarkdown]

    /// `parse` is a test's way to count parses or to see where they run.
    public init(cache: MarkdownCache = .shared, parse: @escaping @Sendable (String) -> [ParsedMarkdown] = ParsedMarkdown.parse) {
        self.cache = cache
        self.parse = parse
    }

    public func build(_ input: FeedInput, style: FeedStyle, previous: FeedRender?) -> FeedRender {
        FeedItems.make(input, style: style, previous: previous, parse: parsed)
    }

    /// The newest screen of the feed, from block `start` on, for a screen too long to build on the main actor.
    func buildFirstScreen(_ input: FeedInput, style: FeedStyle, from start: Int) -> FeedRender {
        FeedItems.make(input, style: style, previous: nil, from: start, parse: parsed)
    }

    /// True when `text` is not in the cache: showing it costs a parse.
    nonisolated func needsParse(_ text: String) -> Bool {
        cache.cached(text) == nil
    }

    /// A parse through the cache, from any thread: the renderer builds a first screen with it on the main actor.
    nonisolated func parsed(_ text: String) -> [ParsedMarkdown] {
        cache.parsed(text, parse: parse)
    }
}
