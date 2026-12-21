@testable import FardeskStore
import Foundation
import Testing

/// Links in chat text (#449): which words become links, which never do, and that colours stay readable.
struct LinkifyTests {
    private func links(_ text: AttributedString) -> [String: URL] {
        var found: [String: URL] = [:]
        for run in text.runs {
            if let url = run.link { found[String(text.characters[run.range])] = url }
        }
        return found
    }

    @Test func aBareWebAddressBecomesALink() {
        let text = Linkify.plain("See https://example.com/a?b=1#c now, and www.example.org too.")
        #expect(links(text) == [
            "https://example.com/a?b=1#c": URL(string: "https://example.com/a?b=1#c")!,
            "www.example.org": URL(string: "https://www.example.org")!,
        ])
    }

    @Test func aMailAddressBecomesAMailtoLink() {
        #expect(links(Linkify.plain("Write to team@example.com.")) == ["team@example.com": URL(string: "mailto:team@example.com")!])
    }

    @Test(arguments: [
        ("Open https://example.com.", "https://example.com"),
        ("(see https://example.com/x)", "https://example.com/x"),
        ("It is https://example.com/a_(b), ok", "https://example.com/a_(b)"),
        ("Really https://example.com?!", "https://example.com"),
        ("\"https://example.com/q\"", "https://example.com/q"),
    ])
    func punctuationAtTheEndIsNotPartOfTheLink(text: String, linked: String) {
        #expect(links(Linkify.plain(text)).keys.sorted() == [linked])
    }

    @Test func otherSchemesAndFileNamesAreNoLinks() {
        #expect(links(Linkify.plain("ftp://example.com/x and file:///etc/hosts and tel:+4312345")).isEmpty)
        #expect(links(Linkify.plain("edit main.py and README.md, then run a.sh")).isEmpty)
        #expect(links(Linkify.plain("example.com without a scheme")).isEmpty)
        #expect(links(Linkify.plain("")).isEmpty)
    }

    @Test func ownWordsKeepTheirMarks() {
        let text = Linkify.plain("a *b* and _c_ https://example.com/x_y_z")
        #expect(String(text.characters) == "a *b* and _c_ https://example.com/x_y_z")
        #expect(links(text).keys.sorted() == ["https://example.com/x_y_z"])
    }

    @Test func markdownLinksStayAndCodeIsLeftAlone() {
        let parsed = ParsedMarkdown.inline("[docs](https://example.com/docs) and `https://example.com/code` and https://example.com/open")
        #expect(links(parsed) == [
            "docs": URL(string: "https://example.com/docs")!,
            "https://example.com/open": URL(string: "https://example.com/open")!,
        ])
    }

    @Test func aLinkInsideEmphasisIsOneLinkAcrossItsRuns() {
        let parsed = ParsedMarkdown.inline("**bold https://example.com/x** end")
        #expect(links(parsed).values.map(\.absoluteString) == ["https://example.com/x"])
        #expect(String(parsed.characters) == "bold https://example.com/x end")
    }

    @Test func parsedAnswersLinkTheirProseHeadingsAndCells() {
        let parts = ParsedMarkdown.parse("# https://example.com/h\n\nSee https://example.com/p\n\n| a |\n|---|\n| https://example.com/c |")
        var count = 0
        for part in parts {
            switch part {
            case .prose(let text), .heading(_, let text): count += links(text).count
            case .table(let header, let rows): count += (header + rows.flatMap { $0 }).map { links($0).count }.reduce(0, +)
            }
        }
        #expect(count == 3)
    }

    @Test func aLinkDoesNotChangeHowATextIsMeasured() {
        let measurer = TextMeasurer(limit: 10)
        let font = MeasureFixtures.font()
        let raw = AttributedString("Read https://example.com/a/very/long/address/that/wraps/around and more words after it")
        let linked = Linkify.link(raw)
        #expect(linked != raw)
        for width in [120.0, 200, 288] {
            #expect(measurer.size(linked, font: font, width: width) == measurer.size(raw, font: font, width: width))
        }
    }
}

/// The colours of the bubbles: a link on a card reads like normal text (4.5:1), in light and in dark.
struct LinkPaletteTests {
    @Test func theMathMatchesTheKnownPairs() {
        #expect(abs(LinkPalette.contrast(0x000000, 0xFFFFFF) - 21) < 0.001)
        #expect(abs(LinkPalette.contrast(0x777777, 0xFFFFFF) - 4.48) < 0.01)
        #expect(LinkPalette.contrast(0x123456, 0x654321) == LinkPalette.contrast(0x654321, 0x123456))
    }

    @Test func aLinkOnACardHasAtLeastFourPointFiveToOne() {
        let light = LinkPalette.contrast(LinkPalette.cardLink.light, LinkPalette.cardFill.light)
        let dark = LinkPalette.contrast(LinkPalette.cardLink.dark, LinkPalette.cardFill.dark)
        #expect(light >= LinkPalette.minimumContrast, "light card: \(light)")
        #expect(dark >= LinkPalette.minimumContrast, "dark card: \(dark)")
    }

    @Test func aLinkInTheOwnBoxIsWhiteLikeItsWords() {
        // The light blue box (#007AFF) is the owner's chosen fill with white words: 4.0:1, the pair every own message has.
        #expect(LinkPalette.contrast(LinkPalette.ownLink, LinkPalette.ownFill.light) >= 3.9)
        #expect(LinkPalette.contrast(LinkPalette.ownLink, LinkPalette.ownFill.dark) >= LinkPalette.minimumContrast)
    }
}
