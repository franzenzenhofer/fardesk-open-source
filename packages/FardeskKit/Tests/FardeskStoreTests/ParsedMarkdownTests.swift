import FardeskStore
import Foundation
import Testing

/// The parse moved from the app into the package: its output is what the app drew before (blocks of
/// `MarkdownBlocks.split`, inline markdown kept with its line breaks), and the cache holds a bounded number of texts.
struct ParsedMarkdownTests {
    private func inline(_ text: String) throws -> AttributedString {
        try AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
    }

    @Test func proseKeepsItsLineBreaksAndInlineMarkdown() throws {
        let text = "Hello **bold** and `code`\nsecond line with a [link](https://example.com)"
        #expect(ParsedMarkdown.parse(text) == [.prose(try inline(text))])
        let parsed = ParsedMarkdown.inline(text)
        #expect(String(parsed.characters).contains("\n"))
        #expect(parsed.runs.contains { $0.link == URL(string: "https://example.com") })
        #expect(parsed.runs.contains { $0.inlinePresentationIntent == .stronglyEmphasized })
    }

    @Test func headingsAndTablesAreTheirOwnBlocks() throws {
        let text = "# Plan\nIntro *now*\n| Drill | Result |\n|---|---|\n| **a** | ok |"
        #expect(ParsedMarkdown.parse(text) == [
            .heading(level: 1, text: try inline("Plan")),
            .prose(try inline("Intro *now*")),
            .table(header: [try inline("Drill"), try inline("Result")], rows: [[try inline("**a**"), try inline("ok")]]),
        ])
    }

    @Test func aFenceIsNoTable() {
        let blocks = ParsedMarkdown.parse("```\n| not | a table |\n|---|---|\n```")
        #expect(blocks == [.prose(ParsedMarkdown.inline("```\n| not | a table |\n|---|---|\n```"))])
    }

    @Test func aFencedBlockKeepsItsLinesAndIsCode() {
        let parsed = ParsedMarkdown.inline("Listing **now**:\n\n```swift\nlet a = 1\n\n  let b = \"**\"\n```\nDone")
        #expect(String(parsed.characters) == "Listing now:\n\nlet a = 1\n\n  let b = \"**\"\nDone")
        let code = parsed.runs.filter { $0.inlinePresentationIntent == .code }.map { String(parsed[$0.range].characters) }
        #expect(code == ["let a = 1\n\n  let b = \"**\""])
    }

    @Test func aFenceStillBeingWrittenIsCodeAndAnEmptyOneIsNothing() {
        #expect(String(ParsedMarkdown.inline("```\ntotal 0\ndrwx").characters) == "total 0\ndrwx")
        #expect(String(ParsedMarkdown.inline("```\n```").characters).isEmpty)
        #expect(String(ParsedMarkdown.inline("").characters).isEmpty)
    }

    @Test func theInlineParseOffTheMainThreadGivesTheSameText() async {
        let text = "**bold**\nline"
        #expect(await ParsedMarkdown.inlineOffMain(text) == ParsedMarkdown.inline(text))
    }

    @Test func theCacheParsesATextOnceAndKeepsAtMostItsLimit() async {
        let cache = MarkdownCache(limit: 2)
        let counter = ParseCounter()
        for text in ["one", "two", "one", "three", "two"] { _ = cache.parsed(text, parse: counter.parse) }
        // The second "one" is a hit and makes it the newest, so "three" pushes out "two", which is then parsed again.
        #expect(counter.count == 4)
        #expect(await cache.parsedOffMain("two") == ParsedMarkdown.parse("two"))
        #expect(cache.cached("two") != nil && cache.cached("one") == nil, "a look into the cache never parses")
    }
}

struct LRUCacheTests {
    @Test func holdsAtMostItsLimitAndDropsTheLeastRecentlyUsed() {
        var cache = LRUCache<String, Int>(limit: 3)
        for (index, key) in ["a", "b", "c"].enumerated() { cache.set(index, for: key) }
        #expect(cache.keys == ["c", "b", "a"])
        #expect(cache.value(for: "a") == 0)
        #expect(cache.keys == ["a", "c", "b"], "a read makes it the newest")
        cache.set(3, for: "d")
        #expect(cache.count == 3 && cache.keys == ["d", "a", "c"], "b was used least recently")
        #expect(cache.value(for: "b") == nil)
    }

    @Test func settingAKnownKeyReplacesItsValueAndMakesItNewest() {
        var cache = LRUCache<String, Int>(limit: 2)
        cache.set(1, for: "a")
        cache.set(2, for: "b")
        cache.set(10, for: "a")
        #expect(cache.keys == ["a", "b"] && cache.value(for: "a") == 10 && cache.count == 2)
        cache.set(3, for: "c")
        #expect(cache.keys == ["c", "a"])
    }

    @Test func aCacheOfOneKeepsOnlyTheNewest() {
        var cache = LRUCache<Int, String>(limit: 1)
        cache.set("x", for: 1)
        cache.set("y", for: 2)
        #expect(cache.keys == [2] && cache.value(for: 1) == nil && cache.value(for: 2) == "y")
        #expect(cache.limit == 1)
    }
}
