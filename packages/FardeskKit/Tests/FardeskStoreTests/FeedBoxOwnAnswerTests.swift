import FardeskModels
import FardeskStore
import Foundation
import Observation
import Testing

private final class WakeFlag: @unchecked Sendable {
    private(set) var isSet = false
    func set() { isSet = true }
}

/// The composer reads `FeedBox.ownAnswer`, not the feed: a streamed row must not wake it (round 10, row 4.9).
@MainActor
struct FeedBoxOwnAnswerTests {
    private let ref = SessionRef(machineID: UUID(), sessionID: "s1")

    private func activity(_ json: String) throws -> Activity {
        try FardeskJSON.makeDecoder().decode(Activity.self, from: Data(json.utf8))
    }

    private func answer(_ id: String) throws -> Activity {
        try activity(#"{"kind":"assistant","id":"\#(id)","ts":"2027-01-15T08:00:00.000Z","text":"Hello"}"#)
    }

    private func question() throws -> Activity {
        try activity("""
        {"kind":"question","id":"req-q1","ts":"2027-01-15T08:00:01.000Z","requestId":"q1","text":"Tea or coffee?","options":["Tea","Coffee"],"state":"pending"}
        """)
    }

    /// Runs `body` with the observer of `ownAnswer` armed; true when the observer was woken.
    private func wakes(_ box: FeedBox, during body: () throws -> Void) rethrows -> Bool {
        let woken = WakeFlag()
        withObservationTracking { _ = box.ownAnswer } onChange: { woken.set() }
        try body()
        return woken.isSet
    }

    @Test func aStreamedRowDoesNotWakeTheComposer() throws {
        let store = FeedStore()
        let box = store.box(for: ref)
        let woken = try wakes(box) {
            store.upsert(try answer("answer-1"), for: ref)
            store.upsert(try answer("answer-2"), for: ref)
        }
        #expect(!woken)
        #expect(box.feed.rows.count == 2, "the rows did arrive")
        #expect(box.ownAnswer == nil)
    }

    @Test func anOpenQuestionWakesTheComposerOnceAndSetsTheTarget() throws {
        let store = FeedStore()
        let box = store.box(for: ref)
        let woken = try wakes(box) { store.upsert(try question(), for: ref) }
        #expect(woken)
        #expect(box.ownAnswer == .question(requestID: "q1"))
    }

    @Test func aRowAfterTheQuestionLeavesTheTargetAndDoesNotWakeAgain() throws {
        let store = FeedStore()
        let box = store.box(for: ref)
        store.upsert(try question(), for: ref)
        let woken = try wakes(box) { store.upsert(try answer("answer-3"), for: ref) }
        #expect(!woken)
        #expect(box.ownAnswer == .question(requestID: "q1"))
    }

    @Test func aRestoredFeedSetsTheTargetToo() throws {
        let store = FeedStore()
        var feed = SessionFeed()
        feed.upsert(try question())
        store.restore(feed.snapshot(), for: ref)
        #expect(store.box(for: ref).ownAnswer == .question(requestID: "q1"))
    }
}
