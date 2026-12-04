@testable import FardeskStore
import Foundation
import Testing

/// The builder parses off the main thread, and one new answer costs about the same on a long feed as on a short one.
struct FeedRowBuilderTests {
    private typealias F = FeedRowFixtures

    @MainActor
    @Test func theParseRunsOffTheMainThread() async {
        let counter = ParseCounter()
        let builder = FeedRowBuilder(cache: MarkdownCache(limit: 10), parse: counter.parse)
        let render = await builder.build(F.input(F.blocks(9)), style: F.style, previous: nil)
        #expect(render.items.count == 9)
        #expect(counter.count == 3 && !counter.ranOnMain)
        let again = await builder.build(F.input(F.blocks(9)), style: F.style, previous: nil)
        #expect(counter.count == 3, "a second build without a previous render finds the parses in the cache")
        #expect(again.items == render.items)
    }

    /// Median seconds to build the render after one new answer on a feed of `count` rows (the previous render reused).
    private static func oneNewAnswer(onFeedOf count: Int) -> Double {
        var blocks = F.blocks(count)
        var edits = FeedBlockEdits()
        edits.changed(from: 0)
        var render = FeedItems.make(F.input(blocks, edits: edits), style: F.style, previous: nil) { _ in [] }
        var times: [Double] = []
        for sample in 0..<SessionFeedCostTests.samples {
            edits.changed(from: blocks.count)
            blocks.append(.assistant(id: "new\(sample)", text: "A new answer **\(sample)** with `code`\nand a second line"))
            let input = F.input(blocks, version: sample + 2, edits: edits)
            let previous = render
            times.append(SessionFeedCostTests.seconds {
                render = FeedItems.make(input, style: F.style, previous: previous, parse: ParsedMarkdown.parse)
            })
        }
        return SessionFeedCostTests.median(times)
    }

    @Test func oneNewAnswerCostsAboutTheSameOnALongFeedAsOnAShortOne() {
        let short = Self.oneNewAnswer(onFeedOf: 200)
        let long = Self.oneNewAnswer(onFeedOf: 2000)
        print("BUILD-MEASURE one new answer: 200 rows \(short * 1e6) us, 2000 rows \(long * 1e6) us, ratio \(long / short)")
        #expect(long < short * 4, "10 times the rows must not cost more than 4 times as much")
    }
}
