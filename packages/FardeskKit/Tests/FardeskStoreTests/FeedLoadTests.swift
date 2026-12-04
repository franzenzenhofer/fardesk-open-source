import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The pending load of a feed: kinds merge by priority, ids by union, a scroll intent is never replaced by none.
struct FeedLoadRequestTests {
    private typealias R = FeedLoadRequest

    @Test func requestsMergeByPriority() {
        let cases: [(name: String, pending: R, new: R, merged: R)] = [
            ("open beats a streamed row", .open, .samePlace(["a"]), R(kind: .open, scroll: .end, ids: ["a"])),
            ("a streamed row after older rows", .older, .samePlace(["a"]), R(kind: .older, scroll: .keepPlace, ids: ["a"])),
            ("newest beats older", .older, .newest, R(kind: .newest, scroll: .keepPlace)),
            ("a jump beats newest", .newest, .jump(to: "r"), R(kind: .jump, scroll: .row("r"), ids: ["r"])),
            ("open beats a jump, its scroll wins", .jump(to: "r"), .open, R(kind: .open, scroll: .end, ids: ["r"])),
            ("a send keeps its scroll under a streamed row", .send, .samePlace(["b"]), R(kind: .samePlace, scroll: .end, ids: ["b"])),
            ("ids are united", .samePlace(["a", "b"]), .samePlace(["b", "c"]), .samePlace(["a", "b", "c"])),
        ]
        for test in cases {
            #expect(test.pending.merged(with: test.new) == test.merged, "\(test.name)")
            #expect(Optional(test.pending).adding(test.new) == test.merged, "\(test.name)")
        }
        #expect((nil as R?).adding(.older) == .older)
        #expect(R.open.isAwaited && R.newest.isAwaited && R.jump(to: "r").isAwaited && R.send.isAwaited && R.samePlace(["a"]).isAwaited)
        #expect(!R.older.isAwaited)
    }

    /// Every change of the store says what kind of load it is; the box hands them over merged, once.
    @Test @MainActor func theStoreTagsEveryChange() throws {
        let store = FeedStore()
        let ref = SessionRef(machineID: UUID(), sessionID: "s")
        let box = store.box(for: ref)
        #expect(box.takeLoad() == nil)
        store.restore(try SessionFeedCostTests.feed(of: 5).snapshot(), for: ref)
        #expect(box.takeLoad() == .open && box.takeLoad() == nil)
        let row = try SessionFeedCostTests.rows(1, from: 5)[0]
        store.upsert(row, for: ref)
        store.upsert(row, for: ref)
        #expect(box.takeLoad() == .samePlace([row.id]), "an identical row changes nothing and adds no load")
        store.prepend(page: try Fixtures.page(items: [], nextBefore: nil), to: ref)
        #expect(box.takeLoad() == .older)
        store.refresh(with: try Fixtures.page(items: try SessionFeedCostTests.rows(1, from: 6), nextBefore: nil), for: ref)
        #expect(box.takeLoad()?.kind == .newest)
        store.markAnswered("q1", for: ref)
        store.unmarkAnswered("q1", for: ref)
        #expect(box.takeLoad() == .samePlace(["q1"]))
        store.clear(ref)
        #expect(box.takeLoad() == .open)
    }
}

/// Which changes are built at once on the main actor: few blocks and no markdown to parse.
struct FeedDirectBuildTests {
    private typealias F = FeedRowFixtures

    private func previous(_ blocks: [FeedBlock], _ edits: FeedBlockEdits) -> FeedRender {
        FeedItems.make(F.input(blocks, edits: edits), style: F.style, previous: nil) { ParsedMarkdown.parse($0) }
    }

    @Test func onlyChangesThatParseNothingAreBuiltAtOnce() {
        let before = FeedBlockEdits()
        let blocks = F.blocks(30)
        let shown = previous(blocks, before)
        func direct(_ new: [FeedBlock], from index: Int) -> Bool {
            var changed = before
            changed.changed(from: index)
            return FeedItems.buildsDirectly(F.input(new, edits: changed), from: shown)
        }
        var grown = blocks
        grown[28] = .assistant(id: "a28", text: "Answer **28**, longer now")
        let cases: [(String, Bool)] = [
            ("a tool step", direct(blocks + [.steps(id: "s30", steps: F.steps)], from: 29)),
            ("a status line", direct(blocks + [.note(id: "n30", symbolName: nil, text: "Session resumed")], from: 29)),
            ("an own message after the answer before it", direct(blocks + F.blocks(1, from: 30), from: 28)),
            ("a new answer", !direct(blocks + [.assistant(id: "a30", text: "new")], from: 29)),
            ("an answer that grew", !direct(grown, from: 28)),
            ("more blocks than a direct build takes", !direct(blocks + (0...FeedItems.directBlocks).map {
                .steps(id: "x\($0)", steps: F.steps)
            }, from: 30)),
        ]
        for (name, holds) in cases { #expect(holds, "\(name)") }
        #expect(FeedItems.buildsDirectly(F.input(blocks, edits: before), from: shown), "a request card: no block changed")
        #expect(!FeedItems.buildsDirectly(F.input(blocks), from: shown), "another feed: every block counts as rebuilt")
    }

    @Test func requestsTellWhetherACardIsShown() throws {
        let request = try #require(try Fixtures.activities().first { $0.isPendingRequest })
        #expect(!FeedRequests.none.showsRequest)
        #expect(FeedRequests(pending: [request], atComputer: [], hasAnswered: false).showsRequest)
        #expect(FeedRequests(pending: [], atComputer: [], hasAnswered: true).showsRequest)
        let feed = SessionFeed(page: try Fixtures.page("everyActivityKind"))
        #expect(FeedRequests(feed).pending == feed.pendingRequests && FeedRequests(feed).atComputer == feed.terminalRequests)
    }
}

/// The build time on a long feed (`FeedRender.buildMilliseconds`): what a request card or a streamed answer waits for
/// beyond the one hop. Printed for the record; the bounds are loose, a debug build on a busy machine.
struct FeedBuildTimeTests {
    @Test func buildTimesOnTwoThousandRows() throws {
        var feed = try SessionFeedCostTests.feed(of: 2000)
        let builder = FeedRowBuilder(cache: MarkdownCache(limit: 400))
        let style = MeasureFixtures.style()
        func make(_ previous: FeedRender?, version: Int) -> FeedRender {
            FeedItems.make(FeedInput(version: version, feed: feed, pending: [], delivered: []), style: style, previous: previous, parse: builder.parsed)
        }
        let cold = make(nil, version: 1)
        let answer = try FeedRowFixtures.row(2000, where: FeedRowFixtures.isAnswer)
        feed.upsert(answer)
        let input = FeedInput(version: 2, feed: feed, pending: [], delivered: [])
        #expect(!FeedItems.buildsDirectly(input, from: cold))
        let streamed = make(cold, version: 2)
        let request = try #require(try Fixtures.activities().first { $0.isPendingRequest })
        feed.upsert(request)
        let asked = FeedInput(version: 3, feed: feed, pending: [], delivered: [])
        #expect(FeedItems.buildsDirectly(asked, from: streamed))
        let card = make(streamed, version: 3)
        #expect(card.requests.pending.contains(request) && card.blockCount == streamed.blockCount)
        print(
            "build time on 2,000 rows: whole feed \(cold.buildMilliseconds) ms, one streamed answer \(streamed.buildMilliseconds) ms,"
                + " a request card (direct) \(card.buildMilliseconds) ms"
        )
        #expect(streamed.buildMilliseconds < 50 && card.buildMilliseconds < 20)
    }
}
