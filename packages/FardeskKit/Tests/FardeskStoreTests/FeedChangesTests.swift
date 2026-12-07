@testable import FardeskStore
import Foundation
import Testing

/// Two renders compared by row id: each row unchanged, state changed, appearance changed or new, the old ones that
/// went removed; only rows added at the very end of a feed that follows its end may animate.
struct FeedChangesTests {
    private typealias F = FeedRowFixtures
    private let ref = SessionRef(machineID: UUID(), sessionID: "s")

    private func make(
        _ blocks: [FeedBlock], previous: FeedRender? = nil, style: FeedStyle = F.style, delivered: Set<String> = [],
        pending: [PendingMessage] = []
    ) -> FeedRender {
        let placement = PendingPlacement(pending, in: SessionFeed())
        return FeedItems.make(F.input(blocks, placement: placement, delivered: delivered), style: style, previous: previous) { _ in [] }
    }

    private struct Case {
        let name: String
        let old: [FeedItem]?
        let new: [FeedItem]
        let rows: [String: FeedChanges.Change]
        var removed: Set<String> = []
        var atEnd: [String] = []
        /// What animates while the feed follows its end.
        var animated: Set<String> = []
    }

    @Test func eachRowIsClassedByItsId() {
        let base = make(F.blocks(6))
        var answer = F.blocks(6)
        answer[4] = .assistant(id: "a4", text: "Answer, longer now")
        var outbox = Outbox()
        let sent = outbox.add(OutgoingMessage(text: "sent words"), to: ref, kind: .reply, at: F.start)
        let bubble = sent.uuidString
        let withBubble = make(F.blocks(6), previous: base, pending: outbox.pending(for: ref))
        let cases: [Case] = [
            Case(name: "first render", old: nil, new: base.items, rows: [:]),
            Case(name: "nothing", old: base.items, new: make(F.blocks(6), previous: base).items, rows: [:]),
            Case(
                name: "a new answer at the end", old: base.items, new: make(F.blocks(8), previous: base).items,
                rows: ["u6": .inserted, "a7": .inserted], atEnd: ["u6", "a7"], animated: ["u6", "a7"]
            ),
            Case(
                name: "older rows above", old: base.items, new: make(F.blocks(3, from: 90) + F.blocks(6), previous: base).items,
                rows: ["u90": .inserted, "a91": .inserted, "s92": .inserted]
            ),
            Case(
                name: "older rows above and a new row at the end", old: base.items,
                new: make(F.blocks(3, from: 90) + F.blocks(7), previous: base).items,
                rows: ["u90": .inserted, "a91": .inserted, "s92": .inserted, "u6": .inserted], atEnd: ["u6"]
            ),
            Case(name: "a delivery mark (no change: every row shows Claude got it, #266)", old: base.items, new: make(F.blocks(6), previous: base, delivered: ["u3"]).items, rows: [:]),
            Case(name: "a changed answer", old: base.items, new: make(answer, previous: base).items, rows: ["a4": .appearanceChanged]),
            Case(name: "the last row gone", old: base.items, new: make(Array(F.blocks(6).dropLast()), previous: base).items, rows: [:], removed: ["s5"]),
            Case(name: "the own bubble", old: base.items, new: withBubble.items, rows: [bubble: .inserted], atEnd: [bubble], animated: [bubble]),
            Case(
                name: "the bubble replaced by its row", old: withBubble.items, new: make(F.blocks(7), previous: base).items,
                rows: ["u6": .inserted], removed: [bubble], atEnd: ["u6"]
            ),
        ]
        for test in cases {
            let changes = FeedChanges(from: test.old, to: test.new)
            #expect(changes.rows == test.rows, "\(test.name)")
            #expect(changes.removed == test.removed, "\(test.name)")
            #expect(changes.insertedAtEnd == test.atEnd, "\(test.name)")
            #expect(changes.isReload == (test.old == nil), "\(test.name)")
            #expect(changes.animatedInserts(following: true) == test.animated, "\(test.name)")
            #expect(changes.animatedInserts(following: false).isEmpty, "\(test.name): nothing animates while reading further up")
        }
        #expect(FeedChanges(from: base.items, to: base.items).isEmpty && !FeedChanges.reload.isEmpty)
    }

    /// A row measured to another height (another width, text size or font) looks different; its content is the same.
    @Test func anotherHeightIsAnAppearanceChange() {
        let first = make(F.blocks(6), style: MeasureFixtures.style())
        let narrow = make(F.blocks(6), previous: first, style: MeasureFixtures.style(width: 120))
        let changes = FeedChanges(from: first.items, to: narrow.items)
        #expect(changes.rows.count == 6 && changes.rows.values.allSatisfy { $0 == .appearanceChanged })
        #expect(changes.animatedInserts(following: true).isEmpty)
    }

    /// A message in flight keeps its words: a new state or a new place is a state change. A new answer above a bubble
    /// that waits at the end is still an insert at the end.
    @Test func aMessageInFlightChangesItsStateOrPlace() {
        let base = make(F.blocks(3))
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "sent words"), to: ref, kind: .reply, at: F.start)
        outbox.set(id, .sending)
        let first = make(F.blocks(3), previous: base, pending: outbox.pending(for: ref))
        outbox.set(id, .sent)
        let sent = make(F.blocks(3), previous: first, pending: outbox.pending(for: ref))
        #expect(FeedChanges(from: first.items, to: sent.items).rows == [id.uuidString: .stateChanged])
        outbox.set(id, .sending)
        let answered = make(F.blocks(5), previous: base, pending: outbox.pending(for: ref))
        let changes = FeedChanges(from: first.items, to: answered.items)
        #expect(changes.rows == ["u3": .inserted, "a4": .inserted, id.uuidString: .stateChanged], "the bubble has a new place")
        #expect(changes.insertedAtEnd == ["u3", "a4"] && changes.animatedInserts(following: true) == ["u3", "a4"])
    }
}

/// The classing runs on the main actor at every publish: on a long feed it is a walk of pointer compares.
struct FeedChangesCostTests {
    @Test func aNewRowOnTwoThousandRowsIsClassedQuickly() {
        let first = FeedItems.make(FeedRowFixtures.input(FeedRowFixtures.blocks(2000)), style: FeedRowFixtures.style, previous: nil) { _ in [] }
        let second = FeedItems.make(FeedRowFixtures.input(FeedRowFixtures.blocks(2001)), style: FeedRowFixtures.style, previous: first) { _ in [] }
        let began = ContinuousClock.now
        let changes = FeedChanges(from: first.items, to: second.items)
        let took = began.duration(to: .now)
        print("classing 2,001 rows against 2,000: \(took)")
        #expect(changes.rows == ["s2000": .inserted] && changes.insertedAtEnd == ["s2000"])
        #expect(took < .milliseconds(20), "a debug build on a busy machine; a release build is many times quicker")
    }
}

/// The debug guard: the flag holds inside `drawing` only, and the read paths check it.
struct FeedDrawGuardTests {
    #if DEBUG
    private static let debug = true
    #else
    private static let debug = false
    #endif

    @Test func theFlagIsSetOnlyWhileARowIsDrawn() {
        #expect(!FeedDrawGuard.isDrawing)
        #expect(FeedDrawGuard.drawing { FeedDrawGuard.isDrawing } == Self.debug, "set while drawing in a Debug build")
        #expect(FeedDrawGuard.drawing { FeedDrawGuard.drawing { 7 } } == 7)
        #expect(!FeedDrawGuard.isDrawing, "cleared after it")
        // Outside a row the read paths read as before.
        FeedDrawGuard.reading("the feed")
        #expect(Outbox().deliveredRows.isEmpty && Outbox().message(UUID()) == nil && !Outbox().isDelivered(rowID: "u0"))
    }
}
