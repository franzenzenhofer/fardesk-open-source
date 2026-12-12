import FardeskFixtures
import FardeskModels
import FardeskStore
import Testing

/// A lookup row that was still running when it reached the phone joins the run before it once its result arrives: the
/// machine's feed then holds the run's row and no longer the running row's id, and no event says so (DCA-4).
struct FeedVanishedRowsTests {
    @Test func aRefreshDropsACachedRowTheNewestPageNoLongerHolds() throws {
        let cached = try SessionFeedCostTests.rows(6)
        var feed = SessionFeed(page: try Fixtures.page(items: cached, nextBefore: "older"))
        // row-5 merged into row-4 on the machine: the newest page ends with row-4.
        let page = try Fixtures.page(items: Array(cached[2...4]), nextBefore: "row-2")
        let changed = feed.refresh(with: page)
        #expect(changed)
        #expect(feed.activities.map(\.id) == ["row-0", "row-1", "row-2", "row-3", "row-4"], "rows older than the page stay")
        #expect(feed.rows.map(\.id) == feed.activities.map(\.id))
        #expect(feed.nextBefore == "older")
    }

    @Test func aPageReadBeforeNewerStreamRowsDropsNothing() throws {
        let cached = try SessionFeedCostTests.rows(6)
        var feed = SessionFeed(page: try Fixtures.page(items: cached, nextBefore: "older"))
        feed.fillIn(from: try Fixtures.page(items: Array(cached[2...4]), nextBefore: "row-2"))
        #expect(feed.activities.map(\.id) == cached.map(\.id), "the stream's row-5 is newer than that page")
    }

    @Test func aRefreshThatListsEveryCachedRowChangesNothing() throws {
        let cached = try SessionFeedCostTests.rows(6)
        var feed = SessionFeed(page: try Fixtures.page(items: cached, nextBefore: "older"))
        let changed = feed.refresh(with: try Fixtures.page(items: Array(cached[3...]), nextBefore: "row-3"))
        #expect(!changed)
        #expect(feed.activities.map(\.id) == cached.map(\.id))
    }
}
