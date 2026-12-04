import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The rows that mark a turn in a conversation still show after the feed's rows come from `FeedItems.make`: the
/// compact boundary ("Conversation compacted", a system row) and the start of a cleared conversation (the /clear
/// command, a user row). The daemon's own contract fixtures go through the feed and the row builder.
struct FeedMarkerRowsTests {
    @Test func aCompactedAndAClearedConversationEachShowAMeasuredRow() throws {
        let compacted = try Fixtures.activity("systemCompacted")
        let cleared = try Fixtures.activity("userClear")
        let feed = SessionFeed(page: try Fixtures.page(items: [compacted, cleared], nextBefore: nil))
        let input = FeedInput(version: 1, feed: feed, pending: [], delivered: [])
        let render = FeedItems.make(input, style: MeasureFixtures.style(), previous: nil, parse: ParsedMarkdown.parse)
        #expect(render.items.map(\.id) == [compacted.id, cleared.id])
        guard render.items.count == 2, case .note(nil, let note) = render.items[0].content,
              case .own(let words, let files) = render.items[1].content
        else { Issue.record("the two rows are missing or of another kind"); return }
        #expect(note == "Conversation compacted")
        #expect(words == "/clear" && files.isEmpty)
        #expect(render.items.allSatisfy { ($0.size?.height ?? 0) > 0 }, "both rows are measured, so both take room")
    }
}
