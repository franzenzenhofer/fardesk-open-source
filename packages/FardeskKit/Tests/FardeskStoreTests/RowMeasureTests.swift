import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The arithmetic per row kind, against numbers computed by hand from `MeasureFixtures` (feed 320 pt wide: rows
/// 288 pt; body lines 20 + 22, title 30, heading 24, table header 18, cells 17, notes 18 + 20, caption 15; chips 30
/// and 31, footer 16, steps 18 and 20, rule 1) and the spacings of `FeedMetrics`.
struct RowMeasureTests {
    private typealias F = MeasureFixtures

    private func size(_ content: FeedItem.Content, footer: Bool = false, measure: RowMeasure = F.measure(), width: Double = 320) -> RowSize? {
        measure.size(of: content, hasFooter: footer, feedWidth: width)
    }

    @Test func anOwnMessageIsItsWordsBoxItsChipsAndItsFooter() throws {
        let files = [AttachedFile(kind: .audio, path: "a.m4a"), AttachedFile(kind: .file, path: "b.pdf")]
        let full = try #require(size(.own(text: "a\nb", files: files), footer: true))
        // Words: 20 + 22 + 9 + 9 = 60. Files: 30 + 8 + 31 = 69. Footer 16. Two spacings of 6.
        #expect(full == RowSize(width: 288, height: 157, parts: [60, 69, 16]))
        #expect(size(.own(text: "Hi", files: []))?.height == 38)
        #expect(size(.own(text: "", files: [files[1]]), footer: true)?.parts == [31, 16])
        #expect(size(.own(text: "", files: [files[1]]), footer: true)?.height == 53)
        #expect(size(.own(text: "Hi", files: [AttachedFile(kind: .image, path: "c.png")])) == nil, "pictures have no size yet")
    }

    @Test func anAnswerIsItsPartsInsideTheCard() throws {
        let parts: [ParsedMarkdown] = [
            .prose(F.plain("x")), .heading(level: 1, text: F.plain("T")), .heading(level: 2, text: F.plain("H")),
            .heading(level: 3, text: F.plain("S")),
            .table(header: [F.plain("A"), F.plain("B")], rows: [[F.plain("1"), F.plain("2")], [F.plain("3"), F.plain("4")]]),
        ]
        let answer = try #require(size(.answer(text: "", parts: parts)))
        // Table: 18 + 17 + 17 + 1 + 3 * 6 + 2 * 4 = 79. Headings: line + 4. Four spacings of 8, card 11 + 11.
        #expect(answer.parts == [20, 34, 28, 28, 79])
        // 20 + 34 + 28 + 28 + 79 + 4 * 8 + 22.
        #expect(answer.height == 243)
        #expect(size(.answer(text: "", parts: []))?.height == 22)
        // An empty header (an empty text: 14), the rule (1), one spacing (6), the table's padding (8) and the card's (22).
        #expect(size(.answer(text: "", parts: [.table(header: [F.plain("")], rows: [])]))?.height == 51)
        // The markdown split leaves empty prose between some blocks: drawn as tall as an empty text, not zero.
        #expect(size(.answer(text: "", parts: [.prose(F.plain("")), .prose(F.plain("x"))]))?.parts == [14, 20])
        #expect(size(.note(symbolName: FardeskSymbol.question, text: ""))?.height == 15)
    }

    @Test func stepsNotesAndWhatIsNotMeasured() {
        let steps = FeedRowFixtures.steps
        #expect(size(.steps(steps))?.height == (steps.isRunning ? 20 : 18))
        #expect(size(.note(symbolName: FardeskSymbol.question, text: "One line"))?.height == 19)
        #expect(size(.note(symbolName: FardeskSymbol.question, text: "a\nb"))?.height == 38)
        #expect(size(.note(symbolName: "unknown.symbol", text: "x")) == nil)
        #expect(size(.note(symbolName: nil, text: "x"))?.height == 15)
        var outbox = Outbox()
        let ref = SessionRef(machineID: UUID(), sessionID: "s")
        let id = outbox.add(OutgoingMessage(text: "on its way"), to: ref, kind: .reply, at: FeedRowFixtures.start)
        let pending = outbox.pending(for: ref).first { $0.id == id }
        #expect(pending.map { size(.pending($0)) == nil } == true, "a message on its way is not measured")
        #expect(size(.note(symbolName: nil, text: "x"), width: 32) == nil, "no room: not measured")
    }

    @Test func aMissingFontLeavesTextRowsUnmeasured() {
        let bare = F.measure(fonts: RowFonts([:]))
        #expect(size(.own(text: "Hi", files: []), measure: bare) == nil)
        #expect(size(.answer(text: "", parts: [.prose(F.plain("x"))]), measure: bare) == nil)
        #expect(size(.answer(text: "", parts: [.table(header: [], rows: [])]), measure: bare) == nil)
        #expect(size(.note(symbolName: FardeskSymbol.question, text: "x"), measure: bare) == nil)
        #expect(size(.steps(FeedRowFixtures.steps), measure: bare) != nil, "a steps line is a fixed part")
    }

    @Test func rowHeightsAreOnWholePixels() {
        let fonts = RowFonts([.body: F.font(first: 20.1, pitch: 22)])
        // 20.1 + 18 = 38.1 points: 114.3 pixels at 3x, drawn as 114.
        #expect(size(.own(text: "Hi", files: []), measure: F.measure(fonts: fonts, scale: 3))?.height == 38)
        #expect(size(.own(text: "Hi", files: []), measure: F.measure(fonts: fonts, scale: 2))?.height == 38)
    }

    @Test func theMeasureComparesByFontsPartsAndScaleNotByItsCache() {
        #expect(F.measure(TextMeasurer(limit: 1)) == F.measure(TextMeasurer(limit: 2)))
        #expect(F.measure(scale: 2) != F.measure(scale: 3))
        #expect(F.measure(fonts: RowFonts([.body: F.font(first: 21)])) != F.measure())
        #expect(F.fonts[.body] == F.font() && F.font(size: 15) != F.font())
    }

    @Test func theMetricsAddUp() {
        #expect(FeedMetrics.stacked([], spacing: 8) == 0)
        #expect(FeedMetrics.stacked([10, 20, 30], spacing: 8) == 76)
        #expect(FeedMetrics.ownPadding.vertical == 18 && FeedMetrics.cardPadding.horizontal == 28)
        #expect(FeedMetrics.rowWidth(feedWidth: 320) == 288)
        #expect(AttachedFile.Kind.chipSymbols == ["waveform", "doc"] && AttachedFile.Kind.image.chipSymbol == "photo")
        #expect(RowParts.noteSymbols.count == 3)
    }
}
