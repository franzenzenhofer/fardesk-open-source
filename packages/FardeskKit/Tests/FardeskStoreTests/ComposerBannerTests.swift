import Foundation
import Testing
@testable import FardeskStore

/// The banner above the reply field: a quote or an edit of one message, said in one line.
struct ComposerBannerTests {
    @Test func aQuoteAndAnEditNameTheirMessageAndSayWhatTheyAre() {
        let quote = ComposerBanner.quote(messageID: "m1", excerpt: "Add a footer")
        let edit = ComposerBanner.edit(messageID: "m2", excerpt: "Add a header")
        #expect(quote.messageID == "m1" && edit.messageID == "m2")
        #expect(quote.title == "Quote" && edit.title == "Edit message")
        #expect(quote.symbol != edit.symbol)
        #expect(quote != ComposerBanner.edit(messageID: "m1", excerpt: "Add a footer"))
    }

    @Test func theExcerptIsOneLine() {
        let banner = ComposerBanner.quote(messageID: "m1", excerpt: "  first line\n\nsecond   line\t")
        #expect(banner.line == "first line second line")
    }

    @Test func aLongExcerptIsCutWithAnEllipsis() {
        let long = String(repeating: "word ", count: 60)
        let line = ComposerBanner.edit(messageID: "m1", excerpt: long).line
        #expect(line.count <= ComposerBanner.excerptLimit)
        #expect(line.hasSuffix("\u{2026}"))
        #expect(!line.contains("  "))
    }

    @Test func anExcerptAtTheLimitStaysWhole() {
        let exact = String(repeating: "a", count: ComposerBanner.excerptLimit)
        #expect(ComposerBanner.quote(messageID: "m1", excerpt: exact).line == exact)
    }
}
