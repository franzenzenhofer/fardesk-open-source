@testable import FardeskStore
import FardeskModels
import Foundation
import Testing

/// An own message that answers a quote is taller by its strip (#448): measured with the numbers the view draws with.
/// Fixture feed 320 pt wide: box text 212 pt, strip text 201 pt; caption lines 15 + 16, body lines 20 + 22.
struct RowMeasureQuoteTests {
    private func height(_ text: String) -> Double? {
        MeasureFixtures.measure().size(of: .own(text: text, files: []), hasFooter: false, feedWidth: 320)?.height
    }

    @Test func theStripAddsItsLinesAndASpacingToTheBox() {
        let plain = height("Hi")
        #expect(plain == 38)
        // Strip 15 + spacing 6 + words 20 + padding 18.
        #expect(height(QuotedReply.compose(quote: "q", answer: "Hi")) == 59)
        // The strip never takes more than two lines: 15 + 16.
        #expect(height(QuotedReply.compose(quote: "a\nb\nc\nd", answer: "Hi")) == 75)
        // A quote and no words: strip and padding only.
        #expect(height(QuotedReply.compose(quote: "q", answer: "")) == 33)
    }

    @Test func aLongQuoteWrapsInTheStripWidthAndStopsAtTwoLines() {
        let long = String(repeating: "word ", count: 80)
        #expect(height(QuotedReply.compose(quote: long, answer: "Hi")) == 75)
    }

    @Test func linksInOwnWordsMeasureLikePlainWords() {
        let url = "https://example.com/a/very/long/address/that/has/to/wrap/around/the/box/edge"
        let withLink = height("Open \(url) now")
        #expect(withLink == MeasureFixtures.measure().size(of: .own(text: "Open \(url) now", files: []), hasFooter: false, feedWidth: 320)?.height)
        let measurer = TextMeasurer(limit: 10)
        let font = MeasureFixtures.font()
        let text = "Open \(url) now"
        #expect(measurer.size(Linkify.plain(text), font: font, width: 212) == measurer.size(AttributedString(text), font: font, width: 212))
    }

    @Test func noCaptionFontMeansNotMeasured() {
        let fonts = RowFonts([.body: MeasureFixtures.font()])
        let measure = MeasureFixtures.measure(fonts: fonts)
        #expect(measure.size(of: .own(text: "> q\n\nHi", files: []), hasFooter: false, feedWidth: 320) == nil)
        #expect(measure.size(of: .own(text: "Hi", files: []), hasFooter: false, feedWidth: 320)?.height == 38)
    }
}
