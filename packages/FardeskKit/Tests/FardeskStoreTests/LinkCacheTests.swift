@testable import FardeskStore
import Foundation
import Testing

/// The words of an own message are scanned for addresses once, however often its bubble is drawn (#458).
struct LinkCacheTests {
    private static let long = String(repeating: "Grüße 👋 see https://example.com/a_(b). and www.example.org, mail me@example.com!\n", count: 200)

    private static func links(_ text: AttributedString) -> [String] {
        text.runs.compactMap { $0.link?.absoluteString }
    }

    @Test func repeatedDrawsOfTheSameTextScanOnceAndAnEditScansAgain() {
        let cache = LinkCache(entries: 8, characters: 100_000)
        var first = AttributedString()
        let cold = ContinuousClock().measure { first = cache.plain(Self.long) }
        let warm = ContinuousClock().measure { for _ in 0..<100 { _ = cache.plain(Self.long) } }
        print("MEASURE links of \(Self.long.utf8.count) bytes: first \(cold), then \(warm / 100) each over 100 draws")
        #expect(cache.scans == 1)
        #expect(cache.prepared(Self.long) == first && first == Linkify.link(AttributedString(Self.long)))
        let edited = cache.plain("now https://example.com/new")
        #expect(cache.scans == 2 && Self.links(edited) == ["https://example.com/new"])
    }

    @Test func onlyTheNewestTextsStay() {
        let cache = LinkCache(entries: 2, characters: 20)
        for text in ["one", "two"] { _ = cache.plain(text) }
        #expect(cache.prepared("one") != nil)
        _ = cache.plain("three")
        #expect(cache.prepared("two") == nil, "the one used longest ago goes")
        #expect(cache.prepared("one") != nil && cache.prepared("three") != nil)
        _ = cache.plain("a text of eighteen")
        #expect(cache.prepared("one") == nil && cache.prepared("three") == nil, "the characters are bounded too")
        _ = cache.plain(Self.long)
        #expect(cache.prepared(Self.long) == nil, "a text too long for the cache is not kept")
    }

    @Test func theBubbleFindsWhatTheMeasureScannedAndTheQuoteStaysApart() throws {
        let text = QuotedReply.compose(quote: "old https://example.com/quoted", answer: "new https://example.com/\(UUID().uuidString)")
        let parts = try #require(QuotedReply.parse(text))
        #expect(Linkify.prepared(parts.answer) == nil)
        let measured = Linkify.plain(parts.answer)
        #expect(Linkify.prepared(parts.answer) == measured)
        #expect(Self.links(measured).count == 1 && Linkify.prepared(parts.quote) == nil)
    }
}
