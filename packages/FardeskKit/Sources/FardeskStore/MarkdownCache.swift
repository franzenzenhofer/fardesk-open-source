import Synchronization

/// The parsed answers of every chat, by text: a chat opened again, or an answer that appears twice, is not parsed again.
/// Safe from any thread; the lock is held only to look up and to store, never while parsing.
public final class MarkdownCache: Sendable {
    /// What a screen of chats needs; the old per-view cache held the same.
    public static let parseLimit = 400
    public static let shared = MarkdownCache(limit: parseLimit)

    private let entries: Mutex<LRUCache<String, [ParsedMarkdown]>>

    public init(limit: Int) {
        entries = Mutex(LRUCache(limit: limit))
    }

    /// The parsed blocks of `text`, from the cache or made now with `parse` (a parse closure is a test's way to count).
    public func parsed(_ text: String, parse: (String) -> [ParsedMarkdown] = ParsedMarkdown.parse) -> [ParsedMarkdown] {
        if let known = cached(text) { return known }
        let made = parse(text)
        entries.withLock { $0.set(made, for: text) }
        return made
    }

    /// The parsed blocks of `text` when they are held; never parses.
    public func cached(_ text: String) -> [ParsedMarkdown]? {
        entries.withLock { $0.value(for: text) }
    }

    /// `parsed` on the global executor: for a view that shows one text outside the feed (a plan card).
    @concurrent
    public func parsedOffMain(_ text: String) async -> [ParsedMarkdown] {
        parsed(text)
    }
}
