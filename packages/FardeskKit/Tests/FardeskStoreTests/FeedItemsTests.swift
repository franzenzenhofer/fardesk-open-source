import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The pure core of the row builder: unchanged rows are reused, only new or changed answers are parsed, and the messages
/// in flight sit where the feed put them before the builder existed.
struct FeedItemsTests {
    private typealias F = FeedRowFixtures

    private func make(_ input: FeedInput, previous: FeedRender? = nil, style: FeedStyle = F.style, counter: ParseCounter) -> FeedRender {
        FeedItems.make(input, style: style, previous: previous, parse: counter.parse)
    }

    @Test func everyBlockBecomesARowWithItsContent() throws {
        let counter = ParseCounter()
        let blocks = F.blocks(3) + [.note(id: "n", symbolName: nil, text: "Session resumed")]
        let render = make(F.input(blocks, version: 7), counter: counter)
        #expect(render.items.map(\.id) == blocks.map(\.id) && render.blockIDs == blocks.map(\.id))
        #expect(render.version == 7 && render.blockCount == 4 && render.canLoadMore && !render.isFirstScreen && !render.isBlank)
        #expect(render.firstBlockID == "u0" && render.lastBlockID == "n")
        guard case .own(let text, let files) = render.items[0].content, case .answer(_, let parts) = render.items[1].content,
              case .steps = render.items[2].content, case .note(nil, "Session resumed") = render.items[3].content
        else { Issue.record("the rows have the wrong content"); return }
        #expect(text == "question 0" && files.isEmpty && parts == ParsedMarkdown.parse("Answer **1** with `code` and a [link](https://example.com)"))
        #expect(render.items[0].state.footer == .transcript(sentAt: F.start, gotIt: true) && render.items[1].state.footer == nil)
        #expect(counter.count == 1)
    }

    @Test func aNewRowAtTheEndParsesOnlyItsAnswerAndKeepsEveryOtherRow() {
        let counter = ParseCounter()
        let first = make(F.input(F.blocks(30)), counter: counter)
        #expect(counter.count == 10)
        let second = make(F.input(F.blocks(32), version: 2), previous: first, counter: counter)
        #expect(counter.count == 11, "only the new answer is parsed")
        #expect(Array(second.items.prefix(30)) == first.items)
    }

    @Test func fiftyOlderRowsAboveReuseEveryNewerRow() {
        let counter = ParseCounter()
        let newer = F.blocks(90, from: 51)
        let first = make(F.input(newer), counter: counter)
        let before = counter.count
        let second = make(F.input(F.blocks(51) + newer, version: 2), previous: first, counter: counter)
        #expect(counter.count - before == F.answers(in: F.blocks(51)), "only the older answers are parsed")
        #expect(Array(second.items.suffix(90)) == first.items)
    }

    /// The feed says which blocks a change rebuilt: the rows before them are carried over as they are, with their state
    /// made again only when the "got it" marks changed.
    @Test func theRowsBeforeTheFirstChangedBlockAreCarriedOver() throws {
        let counter = ParseCounter()
        var feed = try SessionFeedCostTests.feed(of: 60)
        let first = make(FeedInput(version: 1, feed: feed, pending: [], delivered: []), counter: counter)
        let parsed = counter.count
        feed.upsert(try SessionFeedCostTests.rows(1, from: 60)[0])
        let second = make(FeedInput(version: 2, feed: feed, pending: [], delivered: []), previous: first, counter: counter)
        #expect(second.blockIDs == feed.blocks.map(\.id))
        #expect(zip(first.items, second.items).dropLast().allSatisfy { $0 === $1 }, "the same instances")
        #expect(counter.count - parsed <= 1)
        let own = try #require(feed.blocks.first { if case .user = $0 { true } else { false } })
        let third = make(FeedInput(version: 2, feed: feed, pending: [], delivered: [own.id]), previous: second, counter: counter)
        #expect(third.items.first { $0.id == own.id }?.state.footer == .transcript(sentAt: try #require(sentAt(own)), gotIt: true))
        let replaced = SessionFeed(snapshot: feed.snapshot())
        let fourth = make(FeedInput(version: 3, feed: replaced, pending: [], delivered: []), previous: third, counter: counter)
        #expect(fourth.blockIDs == third.blockIDs && counter.count - parsed <= 1, "another feed is compared row by row")
        var far = FeedBlockEdits()
        let behind = far
        for index in 0...FeedBlockEdits.remembered { far.changed(from: index + 10) }
        #expect(far.unchangedBlocks(since: behind) == 0 && far.unchangedBlocks(since: far) == Int.max)
    }

    private func sentAt(_ block: FeedBlock) -> Date? {
        if case .user(_, _, _, let sentAt) = block { sentAt } else { nil }
    }

    @Test func aChangedAnswerIsParsedAgainAndAStateChangeKeepsTheContent() {
        let counter = ParseCounter()
        let blocks = F.blocks(3)
        let first = make(F.input(blocks), counter: counter)
        var changed = blocks
        changed[1] = .assistant(id: "a1", text: "Answer, longer now")
        let second = make(F.input(changed, version: 2, delivered: ["u0"]), previous: first, counter: counter)
        #expect(counter.count == 2)
        #expect(second.items[0].state.footer == .transcript(sentAt: F.start, gotIt: true))
        #expect(second.items[0] == first.items[0], "a delivery changes no row: every row shows Claude got it (#266)")
    }

    @Test func anotherStyleKeepsTheContent() {
        let counter = ParseCounter()
        let first = make(F.input(F.blocks(9)), counter: counter)
        let wider = FeedStyle(width: 600, textSize: 5, boldText: true, displayScale: 2)
        let second = make(F.input(F.blocks(9)), previous: first, style: wider, counter: counter)
        #expect(counter.count == 3 && second.style == wider && second.items == first.items)
    }

    @Test func aFirstScreenHoldsTheNewestRowsAndNoLoadEarlier() {
        let counter = ParseCounter()
        let blocks = F.blocks(200)
        let start = FeedItems.firstScreenStart(of: blocks)
        #expect(start == 200 - FeedItems.firstScreenBlocks)
        let screen = FeedItems.make(F.input(blocks), style: F.style, previous: nil, from: start, parse: counter.parse)
        #expect(screen.isFirstScreen && !screen.canLoadMore && screen.blockCount == FeedItems.firstScreenBlocks)
        #expect(screen.items.map(\.id) == blocks.suffix(FeedItems.firstScreenBlocks).map(\.id))
        #expect(counter.count == F.answers(in: Array(blocks.suffix(FeedItems.firstScreenBlocks))))
        let long = String(repeating: "word ", count: FeedItems.firstScreenCharacters / 5)
        let answers: [FeedBlock] = (0..<10).map { .assistant(id: "long\($0)", text: long) }
        #expect(FeedItems.firstScreenStart(of: answers) == 9, "one long answer fills the screen")
        #expect(FeedItems.firstScreenStart(of: []) == 0)
    }
}

/// The messages in flight among the rows: where `PendingPlacement` put them in the view before the builder existed.
struct FeedItemsPendingTests {
    private let ref = SessionRef(machineID: UUID(), sessionID: "s")
    private let sentAt = Date(timeIntervalSince1970: 1_800_000_000)

    private func feed() throws -> SessionFeed {
        let rows = try [("older", -20.0), ("newer", 10.0)].map { id, seconds in
            try Fixtures.userRow("words of \(id)", id: id, at: sentAt.addingTimeInterval(seconds))
        }
        return SessionFeed(snapshot: FeedSnapshot(activities: rows, nextBefore: nil))
    }

    /// One message delivered (it belongs between the rows) and one still sending (it stays at the end).
    private func outbox() -> (Outbox, delivered: UUID, sending: UUID) {
        var outbox = Outbox()
        let delivered = outbox.add(OutgoingMessage(text: "delivered words"), to: ref, kind: .reply, at: sentAt)
        outbox.set(delivered, .delivered)
        let sending = outbox.add(OutgoingMessage(text: "sending words"), to: ref, kind: .reply, at: sentAt.addingTimeInterval(30))
        outbox.set(sending, .sending)
        return (outbox, delivered, sending)
    }

    /// The order the view drew: for each block its "before" messages, then the block; then the messages at the end.
    private func viewOrder(_ placement: PendingPlacement, _ feed: SessionFeed) -> [String] {
        feed.blocks.flatMap { block in (placement.before[block.id] ?? []).map(\.id.uuidString) + [block.id] }
            + placement.atEnd.map(\.id.uuidString)
    }

    @Test func theMessagesInFlightSitWhereTheViewPutThem() throws {
        let feed = try feed()
        let (outbox, delivered, sending) = outbox()
        let input = FeedInput(version: 1, feed: feed, pending: outbox.pending(for: ref), delivered: outbox.deliveredRows)
        let render = FeedItems.make(input, style: FeedRowFixtures.style, previous: nil) { _ in [] }
        #expect(render.items.map(\.id) == viewOrder(PendingPlacement(outbox.pending(for: ref), in: feed), feed))
        #expect(render.items.map(\.id) == ["older", delivered.uuidString, "newer", sending.uuidString])
        #expect(render.items[3].state.footer == .outbox(.sending, sentAt: sentAt.addingTimeInterval(30)))
        #expect(render.blockCount == 2 && render.hasActivities && !render.canLoadMore && render.hasPending)
        #expect(!FeedItems.make(FeedInput(version: 1, feed: feed, pending: [], delivered: []), style: FeedRowFixtures.style, previous: nil) { _ in [] }.hasPending)
    }

    @Test func aRestateMovesTheMessagesWithoutBuildingARow() throws {
        let feed = try feed()
        let (outbox, delivered, sending) = outbox()
        let empty = FeedInput(version: 1, feed: feed, pending: [], delivered: [])
        let render = FeedItems.make(empty, style: FeedRowFixtures.style, previous: nil) { _ in [] }
        let facts = FeedInput(version: 1, feed: feed, pending: outbox.pending(for: ref), delivered: ["newer"]).outbox
        let restated = FeedItems.restate(render, outbox: facts)
        #expect(restated.items.map(\.id) == ["older", delivered.uuidString, "newer", sending.uuidString])
        #expect(restated.items[2].state.footer == .transcript(sentAt: sentAt.addingTimeInterval(10), gotIt: true))
        #expect(restated.outbox == facts && restated.version == render.version && restated.blockCount == 2)
        #expect(facts.onlyAdds(to: render.outbox) == false, "a row became 'got it'")
        #expect(FeedInput(version: 1, feed: feed, pending: outbox.pending(for: ref), delivered: []).outbox.onlyAdds(to: render.outbox))
    }

    /// A render that does not hold the message's row yet (the build that brings it is on its way): the message waits at
    /// the end. A first screen that starts below the message's row leaves it out: it is above the screen.
    @Test func aMessageBeforeARowNotBuiltGoesToTheEndOrIsLeftOffAFirstScreen() throws {
        let feed = try feed()
        let (outbox, delivered, sending) = outbox()
        let facts = FeedInput(version: 1, feed: feed, pending: outbox.pending(for: ref), delivered: []).outbox
        let older = FeedInput(version: 1, blocks: [feed.blocks[0]], canLoadMore: false, hasActivities: true, outbox: facts)
        let render = FeedItems.make(older, style: FeedRowFixtures.style, previous: nil) { _ in [] }
        #expect(render.items.map(\.id) == ["older", delivered.uuidString, sending.uuidString])
        var early = Outbox()
        let before = early.add(OutgoingMessage(text: "early words"), to: ref, kind: .reply, at: sentAt.addingTimeInterval(-30))
        early.set(before, .delivered)
        let input = FeedInput(version: 1, feed: feed, pending: early.pending(for: ref), delivered: [])
        #expect(input.outbox.placement.before["older"]?.map(\.id) == [before])
        let screen = FeedItems.make(input, style: FeedRowFixtures.style, previous: nil, from: 1) { _ in [] }
        #expect(screen.items.map(\.id) == ["newer"] && screen.isFirstScreen)
        #expect(FeedItems.restate(screen, outbox: input.outbox).items.map(\.id) == ["newer"])
    }
}
