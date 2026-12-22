import FardeskModels
@testable import FardeskStore
import Foundation
import Synchronization
import Testing

/// Blocks, inputs and a counting parse for the row builder's tests.
enum FeedRowFixtures {
    static let start = Date(timeIntervalSince1970: 1_800_000_000)
    static let style = FeedStyle(width: 320, textSize: 3, boldText: false, displayScale: 3)

    /// `count` blocks from `first` on: an own message, an answer with markdown, a steps line, in turn.
    static func blocks(_ count: Int, from first: Int = 0) -> [FeedBlock] {
        (first..<first + count).map { index in
            switch index % 3 {
            case 0: .user(id: "u\(index)", text: "question \(index)", files: [], sentAt: start.addingTimeInterval(Double(index)))
            case 1: .assistant(id: "a\(index)", text: "Answer **\(index)** with `code` and a [link](https://example.com)")
            default: .steps(id: "s\(index)", steps: steps)
            }
        }
    }

    static func answers(in blocks: [FeedBlock]) -> Int {
        blocks.count { if case .assistant = $0 { true } else { false } }
    }

    static func input(
        _ blocks: [FeedBlock], version: Int = 1, placement: PendingPlacement = PendingPlacement([], in: SessionFeed()),
        delivered: Set<String> = [], canLoadMore: Bool = true, edits: FeedBlockEdits = FeedBlockEdits()
    ) -> FeedInput {
        FeedInput(
            version: version, blocks: blocks, edits: edits, canLoadMore: canLoadMore, hasActivities: !blocks.isEmpty,
            outbox: FeedInput.OutboxFacts(placement: placement, delivered: delivered)
        )
    }

    /// The cost tests' row with id `row-<index>` of the first template that `matches` (an answer, an own message).
    static func row(_ index: Int, where matches: (Activity) -> Bool) throws -> Activity {
        for shift in 0..<40 {
            let row = try SessionFeedCostTests.rows(1, from: index, shift: shift)[0]
            if matches(row) { return row }
        }
        return try #require(nil as Activity?, "no template matches")
    }

    static func isAnswer(_ row: Activity) -> Bool {
        if case .assistant = row { true } else { false }
    }

    static func isOwn(_ row: Activity) -> Bool {
        if case .user = row { true } else { false }
    }

    /// A steps teaser made from the contract fixtures.
    static let steps: FeedSteps = {
        let blocks = (try? SessionFeedCostTests.feed(of: 40).blocks) ?? []
        for case .steps(_, let steps) in blocks { return steps }
        preconditionFailure("the fixtures hold tool rows")
    }()
}

/// Counts parses, and those that ran on the main thread, from any thread.
final class ParseCounter: Sendable {
    private let state = Mutex((count: 0, onMain: 0))

    var count: Int { state.withLock { $0.count } }
    var onMain: Int { state.withLock { $0.onMain } }
    var ranOnMain: Bool { onMain > 0 }

    func parse(_ text: String) -> [ParsedMarkdown] {
        let onMain = Thread.isMainThread ? 1 : 0
        state.withLock { $0.count += 1; $0.onMain += onMain }
        return ParsedMarkdown.parse(text)
    }
}
