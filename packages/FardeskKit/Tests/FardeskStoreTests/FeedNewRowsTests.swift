import FardeskStore
import Testing

/// Ticket 182: the "new" pill counts the rows that arrived at the end since the feed stopped following.
struct FeedNewRowsTests {
    @Test func theRowsAfterTheLastOneInSightAreCounted() {
        let ids = ["a", "b", "c", "d", "e"]
        #expect(FeedNewRows.count(blockIDs: ids, lastSeenID: "b") == 3)
        #expect(FeedNewRows.count(blockIDs: ids, lastSeenID: "e") == 0, "nothing arrived yet")
        #expect(FeedNewRows.count(blockIDs: ["older", "a", "b", "c"], lastSeenID: "b") == 1, "older rows above count nothing")
    }

    @Test func nothingSeenOrAFeedLoadedAnewCountsNothing() {
        #expect(FeedNewRows.count(blockIDs: ["a", "b"], lastSeenID: nil) == 0)
        #expect(FeedNewRows.count(blockIDs: ["x", "y"], lastSeenID: "b") == 0)
        #expect(FeedNewRows.count(blockIDs: [], lastSeenID: "b") == 0)
    }

    @Test func thePillSaysHowMany() {
        let table: [(Int, String)] = [
            (0, "New activity"), (1, "1 new"), (3, "3 new"), (99, "99 new"), (100, "99+ new"), (2500, "99+ new"),
        ]
        for (count, words) in table {
            #expect(FeedNewRows.words(count: count) == words)
        }
    }
}
