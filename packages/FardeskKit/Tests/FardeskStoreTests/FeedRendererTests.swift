import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Observation
import Testing

/// The inputs of one chat as the renderer watches them: blocks with their edits, a revision, the requests and the
/// outbox facts.
@MainActor
@Observable
private final class RenderSource {
    var version = 1
    var blocks: [FeedBlock]
    var edits = FeedBlockEdits()
    var requests = FeedRequests.none
    var outbox = FeedInput.OutboxFacts(placement: PendingPlacement([], in: SessionFeed()), delivered: [])
    /// The kind of the next change, taken once by the renderer (as the feed's own `takeLoad`).
    @ObservationIgnored var load: FeedLoadRequest?
    @ObservationIgnored private var olderPages = 0

    init(_ count: Int) {
        blocks = FeedRowFixtures.blocks(count)
    }

    var input: FeedInput {
        defer { load = nil }
        return FeedInput(
            version: version, blocks: blocks, edits: edits, canLoadMore: true, hasActivities: !blocks.isEmpty,
            outbox: outbox, requests: requests, load: load
        )
    }

    /// A page of older rows above ("Load earlier"): ids from 1000 down, one page below the one before.
    func prepend(_ count: Int) {
        olderPages += 1
        edits.changed(from: 0)
        blocks = FeedRowFixtures.blocks(count, from: 1000 - olderPages * count) + blocks
        load = .older
        version += 1
    }

    /// New answers at the end: each needs a parse, so the background builds them.
    func add(_ count: Int) {
        append((0..<count).map { .assistant(id: "new\(blocks.count + $0)", text: "New answer **\(blocks.count + $0)**") })
    }

    /// A tool step at the end: no markdown, built in the hop.
    func addStep() {
        append([.steps(id: "step\(blocks.count)", steps: FeedRowFixtures.steps)])
    }

    /// A request card, no row.
    func ask(_ request: Activity) {
        requests = FeedRequests(pending: requests.pending + [request], atComputer: [], hasAnswered: false)
        version += 1
    }

    private func append(_ new: [FeedBlock]) {
        edits.changed(from: blocks.count)
        blocks += new
        version += 1
    }

    /// A message just sent: it waits at the end.
    func send() -> UUID {
        var box = Outbox()
        let ref = SessionRef(machineID: UUID(), sessionID: "s")
        let id = box.add(OutgoingMessage(text: "sent words"), to: ref, kind: .reply, at: Date())
        outbox = FeedInput.OutboxFacts(placement: PendingPlacement(box.pending(for: ref), in: SessionFeed()), delivered: outbox.delivered)
        return id
    }
}

/// Counts the background builds, the most that ran at once, and can hold them until released.
private actor BuildGate {
    private(set) var started = 0
    private(set) var most = 0
    private var running = 0
    private var held = false
    private var waiting: [CheckedContinuation<Void, Never>] = []

    func hold() { held = true }

    func release() {
        held = false
        waiting.forEach { $0.resume() }
        waiting = []
    }

    func build(_ input: FeedInput, _ style: FeedStyle, _ previous: FeedRender?) async -> FeedRender {
        started += 1
        running += 1
        most = max(most, running)
        if held { await withCheckedContinuation { waiting.append($0) } }
        running -= 1
        return FeedItems.make(input, style: style, previous: previous) { _ in [] }
    }
}

@MainActor
struct FeedRendererTests {
    private let gate = BuildGate()

    private func renderer(_ source: RenderSource, maxHold: Double = FeedLanding.maxHold) -> FeedRenderer {
        let gate = gate
        let renderer = FeedRenderer(builder: FeedRowBuilder(cache: MarkdownCache(limit: 10)), maxHold: maxHold) { await gate.build($0, $1, $2) }
        renderer.start(style: FeedRowFixtures.style) { source.input }
        return renderer
    }

    /// The renderer's hops are quick: the shared wait with 5 s at most, looked at every 5 ms.
    private func rendered(_ what: String, _ condition: @MainActor () async -> Bool) async throws {
        try await eventually(what, timeout: .seconds(5), every: .milliseconds(5), condition)
    }

    /// Long enough for every hop and build that would follow to have run.
    private func settle() async {
        try? await Task.sleep(for: .milliseconds(60))
    }

    @Test func aShortFeedIsRenderedAtOnceWithoutABuild() async throws {
        let renderer = renderer(RenderSource(5))
        #expect(renderer.render?.items.count == 5 && renderer.render?.isFirstScreen == false)
        await settle()
        #expect(await gate.started == 0)
        #expect(renderer.builds == 0)
    }

    @Test func aLongFeedOpensOnItsNewestScreenAndTheRestFollows() async throws {
        let renderer = renderer(RenderSource(200))
        #expect(renderer.render?.isFirstScreen == true && renderer.render?.blockCount == FeedItems.firstScreenBlocks)
        try await rendered("renderer.render?.isFirstScreen == false") { renderer.render?.isFirstScreen == false }
        #expect(renderer.render?.blockCount == 200 && renderer.render?.canLoadMore == true)
        #expect(await gate.started == 1)
    }

    /// Only the newest screen's answers are parsed on the main actor, each once; the rest is parsed by the builder.
    @Test func onlyTheFirstScreenIsParsedOnTheMainActor() async throws {
        let counter = ParseCounter()
        let source = RenderSource(200)
        let renderer = FeedRenderer(builder: FeedRowBuilder(cache: MarkdownCache(limit: 400), parse: counter.parse))
        renderer.start(style: FeedRowFixtures.style) { source.input }
        let screen = FeedRowFixtures.answers(in: Array(source.blocks.suffix(FeedItems.firstScreenBlocks)))
        #expect(counter.onMain == screen && counter.count == screen)
        try await rendered("renderer.render?.isFirstScreen == false") { renderer.render?.isFirstScreen == false }
        #expect(counter.onMain == screen && counter.count == FeedRowFixtures.answers(in: source.blocks))
    }

    @Test func aBurstOfChangesIsOneBuild() async throws {
        let source = RenderSource(5)
        let renderer = renderer(source)
        for _ in 0..<5 { source.add(1) }
        try await rendered("renderer.render?.version == 6") { renderer.render?.version == 6 }
        await settle()
        #expect(renderer.render?.blockCount == 10)
        #expect(await gate.started == 1)
    }

    @Test func neverTwoBuildsAtATimeAndAChangeDuringABuildBuildsAgain() async throws {
        await gate.hold()
        let source = RenderSource(5)
        let renderer = renderer(source)
        source.add(1)
        try await rendered("gate.started == 1") { await gate.started == 1 }
        source.add(1)
        source.add(1)
        await settle()
        #expect(await gate.started == 1, "the second build waits for the first")
        await gate.release()
        try await rendered("renderer.render?.version == 4") { renderer.render?.version == 4 }
        #expect(renderer.render?.blockCount == 8)
        #expect(await gate.started == 2)
        #expect(await gate.most == 1)
    }

    @Test func aSendShowsInTheSameTurnWithoutABuild() async throws {
        let source = RenderSource(5)
        let renderer = renderer(source)
        let sent = source.send()
        renderer.refreshNow()
        #expect(renderer.render?.items.last?.id == sent.uuidString && renderer.render?.version == 1)
        await settle()
        #expect(await gate.started == 0)
    }

    /// Every render the renderer shows says how it differs from the one before: the first is drawn as a whole, a
    /// message sent is an insert at the end.
    @Test func eachRenderCarriesItsChangesAndANewSerial() {
        let source = RenderSource(5)
        let renderer = renderer(source)
        #expect(renderer.render?.changes.isReload == true && renderer.render?.serial == 1)
        let sent = source.send()
        renderer.refreshNow()
        #expect(renderer.render?.changes.insertedAtEnd == [sent.uuidString] && renderer.render?.serial == 2 && renderer.published == 2)
    }

    @Test func aSendDuringABuildShowsAtOnceAndStaysAfterIt() async throws {
        await gate.hold()
        let source = RenderSource(5)
        let renderer = renderer(source)
        source.add(1)
        try await rendered("gate.started == 1") { await gate.started == 1 }
        let sent = source.send()
        try await rendered("renderer.render?.items.last?.id == sent.uuidString") { renderer.render?.items.last?.id == sent.uuidString }
        #expect(renderer.render?.version == 1, "shown on the rows already built")
        await gate.release()
        try await rendered("renderer.render?.version == 2") { renderer.render?.version == 2 }
        #expect(renderer.render?.items.last?.id == sent.uuidString && renderer.render?.blockCount == 6)
    }

    @Test func stopEndsBuildsAndStartCatchesUp() async throws {
        await gate.hold()
        let source = RenderSource(5)
        let renderer = renderer(source)
        source.add(1)
        try await rendered("gate.started == 1") { await gate.started == 1 }
        renderer.stop()
        await gate.release()
        source.add(1)
        renderer.refreshNow()
        await settle()
        #expect(renderer.render?.version == 1, "a stopped renderer does not publish")
        #expect(await gate.started == 1, "a stopped renderer does not build")
        renderer.start(style: FeedRowFixtures.style) { source.input }
        try await rendered("renderer.render?.version == 3") { renderer.render?.version == 3 }
        #expect(renderer.render?.blockCount == 7)
    }

    @Test func anotherStyleBuildsAgain() async throws {
        let renderer = renderer(RenderSource(5))
        let wider = FeedStyle(width: 600, textSize: 3, boldText: false, displayScale: 3)
        renderer.setStyle(wider)
        renderer.setStyle(wider)
        try await rendered("renderer.render?.style == wider") { renderer.render?.style == wider }
        #expect(await gate.started == 1)
    }

    /// "Event to row" ends with the first render that holds the streamed row, not with an older one still on its way.
    @Test func aStreamedRowWaitsForTheRenderOfItsRevision() throws {
        let box = FeedBox()
        box.isOnScreen = true
        let row = try SessionFeedCostTests.rows(1)[0]
        _ = box.change(.samePlace([row.id])) { $0.upsert(row) }
        box.noteStreamed(at: Date())
        #expect(!box.waitsForDraw(of: box.revision - 1) && box.waitsForDraw(of: box.revision))
        #expect(box.takeStreamed(drawnAt: Date()) != nil && !box.waitsForDraw(of: box.revision))
    }

    /// A feed that showed nothing gets rows while an older build runs: the rows show at once and the older build's
    /// render, which would hide them again, is dropped.
    @Test func rowsOfABlankFeedShowAtOnceAndAnOlderBuildDoesNotHideThem() async throws {
        await gate.hold()
        let source = RenderSource(0)
        let renderer = renderer(source)
        #expect(renderer.render?.isBlank == true)
        renderer.setStyle(FeedStyle(width: 600, textSize: 3, boldText: false, displayScale: 3))
        try await rendered("gate.started == 1") { await gate.started == 1 }
        source.add(3)
        renderer.refreshNow()
        #expect(renderer.render?.blockCount == 3 && renderer.render?.version == 2)
        await gate.release()
        await settle()
        #expect(renderer.render?.blockCount == 3 && renderer.render?.version == 2)
    }

    // MARK: Row 2.5: loads, the direct path, the lines below the rows

    private func renderer(_ store: FeedStore, _ ref: SessionRef) -> FeedRenderer {
        let gate = gate
        let box = store.box(for: ref)
        let renderer = FeedRenderer(builder: FeedRowBuilder(cache: MarkdownCache(limit: 10))) { await gate.build($0, $1, $2) }
        renderer.start(style: FeedRowFixtures.style) {
            FeedInput(version: box.revision, feed: box.feed, pending: [], delivered: [], load: box.takeLoad())
        }
        return renderer
    }

    /// A tool step needs no markdown: it is built in the hop, with no background build.
    @Test func aToolStepShowsInTheHopWithoutABuild() async throws {
        let source = RenderSource(30)
        let renderer = renderer(source)
        source.addStep()
        try await rendered("renderer.render?.version == 2") { renderer.render?.version == 2 }
        await settle()
        #expect(renderer.render?.lastBlock?.id == "step30" && renderer.render?.blockCount == 31)
        #expect(await gate.started == 0)
        source.add(1)
        try await rendered("renderer.render?.version == 3") { renderer.render?.version == 3 }
        #expect(await gate.started == 1, "a new answer is parsed in the background")
    }

    /// A request card comes with the render, in the hop, and the rows stay the same instances.
    @Test func aRequestCardComesWithTheRenderInTheHop() async throws {
        let source = RenderSource(30)
        let renderer = renderer(source)
        let before = try #require(renderer.render)
        let request = try #require(try Fixtures.activities().first { $0.isPendingRequest })
        source.ask(request)
        try await rendered("renderer.render?.version == 2") { renderer.render?.version == 2 }
        #expect(renderer.render?.requests.pending.map(\.id) == [request.id] && renderer.render?.requests.showsRequest == true)
        #expect(renderer.render?.changes.isEmpty == true && zip(before.items, renderer.render?.items ?? []).allSatisfy { $0 === $1 })
        #expect(await gate.started == 0)
    }

    /// 200 stream events in one turn: one snapshot, one build, one render, answering one merged load.
    @Test func aBurstOfTwoHundredEventsIsOneBuildAndOneRender() async throws {
        let store = FeedStore()
        let ref = SessionRef(machineID: UUID(), sessionID: "s")
        store.restore(try SessionFeedCostTests.feed(of: 30).snapshot(), for: ref)
        let renderer = renderer(store, ref)
        await settle()
        #expect(renderer.render?.load.kind == .open)
        let (builds, published) = (await gate.started, renderer.published)
        let rows = try SessionFeedCostTests.rows(200, from: 30)
        for row in rows { store.upsert(row, for: ref) }
        try await rendered("renderer.render?.version == store.box(for: ref).revision") { renderer.render?.version == store.box(for: ref).revision }
        await settle()
        #expect(await gate.started - builds == 1 && renderer.published - published == 1)
        #expect(renderer.render?.load == .samePlace(Set(rows.map(\.id))))
    }

    /// The kind of load the feed changed by reaches the render; several in one turn are merged.
    @Test func theRenderSaysWhichLoadItAnswers() async throws {
        let store = FeedStore()
        let ref = SessionRef(machineID: UUID(), sessionID: "s")
        let page = try Fixtures.page(items: try SessionFeedCostTests.rows(12, from: 100), nextBefore: "older")
        store.restore(SessionFeed(page: page).snapshot(), for: ref)
        let renderer = renderer(store, ref)
        let older = try Fixtures.page(items: try SessionFeedCostTests.rows(6, from: 50), nextBefore: nil)
        let streamed = try SessionFeedCostTests.rows(1, from: 112)[0]
        store.prepend(page: older, to: ref)
        store.upsert(streamed, for: ref)
        try await rendered("renderer.render?.version == store.box(for: ref).revision") { renderer.render?.version == store.box(for: ref).revision }
        await settle()
        #expect(renderer.render?.load == FeedLoadRequest(kind: .older, scroll: .keepPlace, ids: [streamed.id]))
        #expect(renderer.render?.animatedInserts(following: true).isEmpty == true, "older rows land without animation")
        // An own message always starts a block of its own: an insert at the end, built in the hop.
        let next = try FeedRowFixtures.row(113, where: FeedRowFixtures.isOwn)
        store.upsert(next, for: ref)
        try await rendered("renderer.render?.version == store.box(for: ref).revision") { renderer.render?.version == store.box(for: ref).revision }
        await settle()
        #expect(renderer.render?.load == .samePlace([next.id]))
        #expect(renderer.render?.animatedInserts(following: true) == Set(renderer.render?.changes.insertedAtEnd ?? []))
        #expect(renderer.render?.animatedInserts(following: true).isEmpty == false, "a streamed row at the end fades in")
    }
}

// MARK: Row 2.6: renders land when the owner's hand is free

extension FeedRendererTests {
    /// Two tool steps while a menu is open: nothing lands, the newest waits, and both land in one render when the menu
    /// closes, compared with what the feed showed and announced to the feed right before.
    @Test func aRenderWaitsWhileTheHandIsBusyAndLandsWhenItIsFree() async throws {
        let source = RenderSource(30)
        let renderer = renderer(source)
        var landings: [(new: Int, shown: Int?)] = []
        renderer.willLand = { landings.append(($0.version, $1?.version)) }
        renderer.began(.menu("bubble"))
        source.addStep()
        await settle()
        source.addStep()
        await settle()
        #expect(renderer.render?.version == 1 && renderer.published == 1, "nothing lands while the menu is open")
        renderer.ended(.menu("bubble"))
        #expect(renderer.render?.version == 3 && renderer.published == 2)
        #expect(renderer.render?.changes.insertedAtEnd == ["step30", "step31"])
        #expect(landings.count == 1 && landings.first?.new == 3 && landings.first?.shown == 1)
    }

    /// Builds go on while a render waits, from the render that waits: a second answer builds once, not again and again.
    @Test func buildsGoOnFromTheWaitingRender() async throws {
        let source = RenderSource(30)
        let renderer = renderer(source)
        renderer.began(.keyboard)
        source.add(1)
        try await rendered("gate.started == 1") { await gate.started == 1 }
        await settle()
        source.add(1)
        try await rendered("gate.started == 2") { await gate.started == 2 }
        await settle()
        #expect(await gate.started == 2 && renderer.render?.version == 1)
        renderer.ended(.keyboard)
        #expect(renderer.render?.version == 3 && renderer.render?.blockCount == 32)
    }

    /// The owner's own message shows in the same turn, and a request for him at once, also while the hand is busy.
    @Test func theOwnersMessageAndARequestForHimNeverWait() async throws {
        let source = RenderSource(30)
        let renderer = renderer(source)
        renderer.began(.keyboard)
        let sent = source.send()
        renderer.refreshNow()
        #expect(renderer.render?.items.last?.id == sent.uuidString)
        let request = try #require(try Fixtures.activities().first { $0.isPendingRequest })
        source.ask(request)
        try await rendered("renderer.render?.requests.pending.isEmpty == false") { renderer.render?.requests.pending.isEmpty == false }
        #expect(renderer.render?.requests.pending.map(\.id) == [request.id])
    }

    /// An end event that never comes: the render lands after the longest wait, and the reason is forgotten.
    @Test func aWaitingRenderLandsAfterTheLongestWait() async throws {
        let source = RenderSource(30)
        let renderer = renderer(source, maxHold: 0.05)
        renderer.began(.menu("lost"))
        source.addStep()
        try await rendered("renderer.render?.version == 2") { renderer.render?.version == 2 }
        #expect(renderer.render?.version == 2)
        source.addStep()
        try await rendered("renderer.render?.version == 3") { renderer.render?.version == 3 }
        #expect(renderer.render?.version == 3, "the missed reason holds no more")
    }

    /// A stopped feed drops what waits; started again, it lands what is there.
    @Test func stopDropsTheWaitingRender() async throws {
        let source = RenderSource(30)
        let renderer = renderer(source)
        renderer.began(.menu("bubble"))
        source.addStep()
        await settle()
        renderer.stop()
        renderer.ended(.menu("bubble"))
        #expect(renderer.render?.version == 1)
        renderer.start(style: FeedRowFixtures.style) { source.input }
        try await rendered("renderer.render?.version == 2") { renderer.render?.version == 2 }
        #expect(renderer.render?.lastBlock?.id == "step30")
    }
}

// MARK: Row 2.8 with rows 2.6 and 2.7: older rows during the owner's scroll

extension FeedRendererTests {
    /// A load that starts by itself is often followed by more scrolling. Its rows, ready while the owner's finger moves
    /// the feed, wait (with a row at the end that came meanwhile), land when the feed rests, and the row at the top of
    /// the screen where he stopped stays where it is.
    @Test func olderRowsReadyDuringTheOwnersScrollLandAtRestAndKeepTheRowBeingRead() async throws {
        typealias A = FeedAnchorFixtures
        let source = RenderSource(6)
        let renderer = renderer(source)
        let memory = FeedScrollMemory()
        memory.follows = false
        renderer.willLand = { memory.willLand($0, over: $1) }
        for (id, frame) in A.frames(of: try #require(renderer.render)) { memory.rowLaidOut(id, at: frame) }
        memory.measured(A.screen(top: 200, bottom: 500))
        memory.scrolling = true
        renderer.began(.scroll)
        source.prepend(3)
        try await rendered("gate.started == 1") { await gate.started == 1 }
        // A tool step at the end: built in the hop from the waiting render, or after it in the background.
        source.addStep()
        await settle()
        await settle()
        #expect(renderer.render?.version == 1 && memory.anchorID == nil, "nothing lands under the finger")
        // He scrolled on before the feed rested: the screen at rest is the one that counts.
        memory.measured(A.screen(top: 316, bottom: 616))
        memory.scrolling = false
        renderer.ended(.scroll)
        let landed = try #require(renderer.render)
        #expect(landed.version == 3 && landed.blockCount == 10 && landed.load.putsRowsAbove, "one landing with both changes")
        #expect(memory.anchorID == "s2", "the first row on the still screen")
        for (id, frame) in A.frames(of: landed) { memory.rowLaidOut(id, at: frame) }
        #expect(memory.target() == 664, "s2 is back where it was on screen: three rows (348 pt) further down")
    }

    /// Two pages, the owner scrolling between them: each lands at a rest and is anchored there; a page that was asked
    /// for while one waits lands with it, once.
    @Test func twoOlderPagesInARow() async throws {
        let source = RenderSource(6)
        let renderer = renderer(source)
        source.prepend(3)
        try await rendered("renderer.render?.blockCount == 9") { renderer.render?.blockCount == 9 }
        #expect(renderer.render?.load.putsRowsAbove == true)
        renderer.began(.scroll)
        source.prepend(3)
        try await rendered("gate.started == 2") { await gate.started == 2 }
        await settle()
        source.prepend(3)
        try await rendered("gate.started == 3") { await gate.started == 3 }
        await settle()
        #expect(renderer.render?.blockCount == 9, "both pages wait for the rest")
        let published = renderer.published
        renderer.ended(.scroll)
        #expect(renderer.render?.blockCount == 15 && renderer.published == published + 1)
        #expect(renderer.render?.items.first?.id == "a991" && renderer.render?.load.putsRowsAbove == true)
    }
}
