import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The builder measures while it builds: rows of a measured style carry sizes, the same style keeps them, another style
/// (width, text size, fonts) measures again and parses nothing.
struct FeedItemsMeasureTests {
    private typealias F = FeedRowFixtures
    private typealias M = MeasureFixtures

    private func make(_ input: FeedInput, _ style: FeedStyle, previous: FeedRender? = nil, counter: ParseCounter) -> FeedRender {
        FeedItems.make(input, style: style, previous: previous, parse: counter.parse)
    }

    @Test func aMeasuredStyleGivesEveryMeasurableRowItsSize() throws {
        let counter = ParseCounter()
        let render = make(F.input(F.blocks(9)), M.style(), counter: counter)
        #expect(render.items.allSatisfy { $0.size?.width == 288 && ($0.size?.height ?? 0) > 0 })
        let own = try #require(render.items.first)
        // One line of words (20 + 18) and the footer (16), 6 apart.
        #expect(own.size?.parts == [38, 16] && own.size?.height == 60)
        #expect(make(F.input(F.blocks(9)), M.style(measure: nil), counter: counter).items.allSatisfy { $0.size == nil })
    }

    @Test func theSameStyleKeepsTheRowsAndAnotherStyleMeasuresWithoutParsing() throws {
        let counter = ParseCounter()
        let input = F.input(F.blocks(30))
        let first = make(input, M.style(), counter: counter)
        let parsed = counter.count
        let again = make(F.input(F.blocks(30), version: 2), M.style(), previous: first, counter: counter)
        #expect(zip(first.items, again.items).allSatisfy { $0 === $1 } && counter.count == parsed)
        let narrow = make(F.input(F.blocks(30), version: 3), M.style(width: 120), previous: again, counter: counter)
        #expect(counter.count == parsed, "a style change parses nothing")
        #expect(narrow.items.allSatisfy { $0.size?.width == 88 })
        guard case .answer(_, let before) = first.items[1].content, case .answer(_, let after) = narrow.items[1].content else {
            Issue.record("the second row is an answer")
            return
        }
        #expect(before == after && (narrow.items[1].size?.height ?? 0) > (first.items[1].size?.height ?? 0))
        let fonts = make(F.input(F.blocks(30), version: 4), M.style(measure: M.measure(scale: 2)), previous: first, counter: counter)
        #expect(counter.count == parsed && fonts.style.measure == M.measure(scale: 2))
        let unmeasured = make(F.input(F.blocks(30), version: 5), M.style(measure: nil), previous: first, counter: counter)
        #expect(unmeasured.items.allSatisfy { $0.size == nil } && counter.count == parsed)
    }

    /// A first screen is built on the main actor without sizes; the build after it measures, and parses nothing again.
    @Test func aFirstScreenIsMeasuredByTheBuildAfterIt() {
        let counter = ParseCounter()
        let blocks = F.blocks(60)
        let start = FeedItems.firstScreenStart(of: blocks)
        let screen = FeedItems.make(F.input(blocks), style: M.style().unmeasured, previous: nil, from: start, parse: counter.parse)
        #expect(screen.isFirstScreen && screen.items.allSatisfy { $0.size == nil } && screen.style.measure == nil)
        let parsed = counter.count
        let full = make(F.input(blocks), M.style(), previous: screen, counter: counter)
        #expect(full.items.allSatisfy { $0.size != nil })
        #expect(counter.count - parsed == F.answers(in: Array(blocks[..<start])), "only the rows above the screen are parsed")
    }

    /// The rows before the first changed block are carried over; in another style they are measured again too.
    @Test func carriedRowsAreMeasuredAgainInAnotherStyle() throws {
        let counter = ParseCounter()
        var feed = try SessionFeedCostTests.feed(of: 60)
        let first = make(FeedInput(version: 1, feed: feed, pending: [], delivered: []), M.style(), counter: counter)
        feed.upsert(try SessionFeedCostTests.rows(1, from: 60)[0])
        let same = make(FeedInput(version: 2, feed: feed, pending: [], delivered: []), M.style(), previous: first, counter: counter)
        #expect(zip(first.items, same.items).dropLast().allSatisfy { $0 === $1 })
        feed.upsert(try SessionFeedCostTests.rows(1, from: 61)[0])
        let wide = make(FeedInput(version: 3, feed: feed, pending: [], delivered: []), M.style(width: 500), previous: same, counter: counter)
        let measured = wide.items.compactMap(\.size)
        #expect(!measured.isEmpty && measured.allSatisfy { $0.width == 468 })
    }

    /// The cost of measuring, per row, on a cold cache and again on a warm one (printed for the round's numbers). The
    /// bound is loose: it catches a measurer gone quadratic, not a busy machine.
    @Test func measuringCostsLittlePerRow() {
        let rich = "# Totals\n\nThe **page order** and `totals` 🎉 are kept.\n\n| File | Pages |\n|---|---|\n| `a.pdf` | **12** |\n\n"
            + "See https://example.com/reports/a-very-long-path-without-any-break/totals.html for it."
        let blocks: [FeedBlock] = (0..<600).map { index in
            switch index % 3 {
            case 0: .user(id: "u\(index)", text: "Question \(index): does the parser keep the page order?", files: [], sentAt: F.start)
            case 1: .assistant(id: "a\(index)", text: "Answer \(index)\n\n" + rich)
            default: .note(id: "n\(index)", symbolName: nil, text: "Session resumed \(index)")
            }
        }
        let parsed = Dictionary(uniqueKeysWithValues: blocks.compactMap { block -> (String, [ParsedMarkdown])? in
            if case .assistant(_, let text) = block { (text, ParsedMarkdown.parse(text)) } else { nil }
        })
        func build(_ style: FeedStyle) -> Duration {
            ContinuousClock().measure { _ = FeedItems.make(F.input(blocks), style: style, previous: nil) { parsed[$0] ?? [] } }
        }
        let measure = M.measure(TextMeasurer(limit: TextMeasurer.limit))
        let plain = build(M.style(measure: nil))
        let cold = build(M.style(measure: measure))
        let warm = build(M.style(measure: measure))
        let perRow = { (time: Duration) in (time - plain) / blocks.count }
        print("measured rows: \(perRow(cold)) per row on a cold cache, \(perRow(warm)) in a second build (600 rows, 200 answers with a table)")
        #expect(perRow(cold) < .milliseconds(5))
    }

    @Test func aChangedStateKeepsTheSizeAndAMessageOnItsWayHasNone() throws {
        let counter = ParseCounter()
        let first = make(F.input(F.blocks(3)), M.style(), counter: counter)
        let got = make(F.input(F.blocks(3), delivered: ["u0"]), M.style(), previous: first, counter: counter)
        #expect(got.items[0] === first.items[0], "every row of the chat already shows Claude got it: a delivery changes no row (#266)")
        var outbox = Outbox()
        let ref = SessionRef(machineID: UUID(), sessionID: "s")
        _ = outbox.add(OutgoingMessage(text: "on its way"), to: ref, kind: .reply, at: F.start)
        let facts = FeedInput.OutboxFacts(placement: PendingPlacement(outbox.pending(for: ref), in: SessionFeed()), delivered: [])
        let restated = FeedItems.restate(got, outbox: facts)
        #expect(restated.items.count == 4 && restated.items.last?.size == nil)
        #expect(restated.items.prefix(3).map(\.size) == got.items.map(\.size))
    }
}
