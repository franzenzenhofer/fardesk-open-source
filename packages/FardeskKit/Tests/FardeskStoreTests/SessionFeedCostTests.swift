import FardeskFixtures
import FardeskModels
import FardeskStore
import Foundation
import Testing

/// The cost of changing a long feed: one new row, or a refresh with the newest page, must not grow with the feed.
/// Ratios, never absolute milliseconds, so a loaded machine does not fail them.
struct SessionFeedCostTests {
    static let start = Date(timeIntervalSince1970: 1_800_000_000)

    /// `count` rows, a mix of messages and tool rows, with ids `row-<n>` and one second between them.
    static func rows(_ count: Int, from first: Int = 0, shift: Int = 0) throws -> [Activity] {
        let templates = try Fixtures.activities().filter { !$0.isPendingRequest && !$0.isTerminalRequest }
        try #require(!templates.isEmpty)
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return try (first..<first + count).map { index in
            let encoded = try FardeskJSON.makeEncoder().encode(templates[(index + shift) % templates.count])
            var object = try #require(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
            object["id"] = "row-\(index)"
            object["ts"] = formatter.string(from: start.addingTimeInterval(Double(index)))
            return try FardeskJSON.makeDecoder().decode(Activity.self, from: JSONSerialization.data(withJSONObject: object))
        }
    }

    static func feed(of count: Int) throws -> SessionFeed {
        SessionFeed(page: try Fixtures.page(items: try rows(count), nextBefore: "older"))
    }

    /// The fastest change to a feed of 200 rows and to one of 2,000, in seconds.
    private static func cost<Input>(
        prepare: (_ count: Int, _ sample: Int) throws -> Input, change: (inout SessionFeed, Input) -> Void
    ) throws -> (short: Double, long: Double) {
        func inputs(_ count: Int) throws -> [Input] { try (0..<CostMeasure.samples).map { try prepare(count, $0) } }
        var short = try feed(of: 200), long = try feed(of: 2000)
        let shortInputs = try inputs(200), longInputs = try inputs(2000)
        return CostMeasure.fastest(
            { sample in CostMeasure.seconds { change(&short, shortInputs[sample]) } },
            { sample in CostMeasure.seconds { change(&long, longInputs[sample]) } }
        )
    }

    /// One new newest row.
    private static func oneNewRow() throws -> (short: Double, long: Double) {
        try cost(prepare: { count, sample in try rows(1, from: count + sample)[0] }, change: { feed, row in feed.upsert(row) })
    }

    /// A page of the newest 50 rows plus one new row, as an opened chat is refreshed when the machine answers (the feed
    /// grows by one row per sample).
    private static func refreshWithAPage() throws -> (short: Double, long: Double) {
        try cost(
            prepare: { count, sample in try Fixtures.page(items: try rows(51, from: count - 50 + sample), nextBefore: "older") },
            change: { feed, page in feed.refresh(with: page) }
        )
    }

    @Test func oneNewRowCostsTheSameOnALongFeedAsOnAShortOne() throws {
        let (short, long) = try Self.oneNewRow()
        print("FEED-MEASURE one new row: 200 rows \(short * 1e6) us, 2000 rows \(long * 1e6) us, ratio \(long / short)")
        #expect(long < short * 4, "10 times the rows must not cost more than 4 times as much")
    }

    @Test func refreshingWithTheNewestPageCostsTheSameOnALongFeedAsOnAShortOne() throws {
        let (short, long) = try Self.refreshWithAPage()
        print("FEED-MEASURE refresh with 50: 200 rows \(short * 1e6) us, 2000 rows \(long * 1e6) us, ratio \(long / short)")
        #expect(long < short * 4)
    }

    @Test func aRefreshWithAnUnchangedPageDoesNoWork() throws {
        var feed = try Self.feed(of: 2000)
        let same = try Fixtures.page(items: try Self.rows(50, from: 1950), nextBefore: "older")
        let changed = feed.refresh(with: same)
        #expect(!changed)
    }

    @Test func incrementalUpdatesGiveTheSameDerivedDataAsAFullRebuild() throws {
        let first = try Self.rows(60)
        var feed = SessionFeed()
        for step in 0..<60 {
            feed.upsert(first[step * 7 % 60])
            #expect(feed.blocks == FeedBlock.group(feed.rows))
        }
        for (step, row) in try Self.rows(60, shift: 3).enumerated() where step % 2 == 0 {
            feed.upsert(row)
            #expect(feed.blocks == FeedBlock.group(feed.rows))
            #expect(feed.rows == feed.activities.filter { !$0.isPendingRequest && !$0.isTerminalRequest })
        }
        #expect(feed.activities.map(\.id) == first.map(\.id))
        let rebuilt = SessionFeed(snapshot: feed.snapshot(limit: 1000))
        #expect(rebuilt.blocks == feed.blocks)
        #expect(rebuilt.pendingRequests == feed.pendingRequests)
    }

    @Test func theFeedStaysInOrderAndGroupedAfterManyIncrementalRows() throws {
        var feed = try Self.feed(of: 300)
        for row in try Self.rows(40, from: 300) { feed.upsert(row) }
        let all = try Self.rows(340)
        #expect(feed.activities.map(\.id) == all.map(\.id))
        #expect(feed.blocks == FeedBlock.group(feed.rows))
    }
}
