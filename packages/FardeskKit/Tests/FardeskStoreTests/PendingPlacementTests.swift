import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// A message the machine took into the chat sits at the time it was written, not below every newer answer.
struct PendingPlacementTests {
    private let ref = SessionRef(machineID: UUID(), sessionID: "s")
    private let sentAt = Date(timeIntervalSince1970: 1_800_000_000)

    private func feed(_ rows: [Activity]) -> SessionFeed {
        SessionFeed(snapshot: FeedSnapshot(activities: rows, nextBefore: "older"))
    }

    private func row(_ id: String, after seconds: Double) throws -> Activity {
        try Fixtures.userRow("words of \(id)", id: id, at: sentAt.addingTimeInterval(seconds))
    }

    private func outbox(_ state: PendingMessage.State) -> (Outbox, UUID) {
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "a message nobody else said"), to: ref, kind: .reply, at: sentAt)
        outbox.set(id, state)
        return (outbox, id)
    }

    /// The window moved on while Claude worked: every loaded row is newer than the message and its own row is not loaded.
    @Test func aDeliveredMessageWhoseRowIsNotLoadedSitsAboveTheNewerRows() throws {
        let feed = feed([try row("first", after: 30), try row("second", after: 60)])
        let (outbox, id) = outbox(.delivered)
        let placement = PendingPlacement(outbox.pending(for: ref), in: feed)
        #expect(placement.before["first"]?.map(\.id) == [id])
        #expect(placement.atEnd.isEmpty)
    }

    @Test func aDeliveredMessageSitsBetweenOlderAndNewerRows() throws {
        let feed = feed([try row("older", after: -20), try row("newer", after: 10)])
        let (outbox, id) = outbox(.delivered)
        let placement = PendingPlacement(outbox.pending(for: ref), in: feed)
        #expect(placement.before["newer"]?.map(\.id) == [id])
        #expect(placement.before["older"] == nil)
    }

    @Test func aDeliveredMessageWithNoNewerRowStaysAtTheEnd() throws {
        let feed = feed([try row("older", after: -20)])
        let (outbox, id) = outbox(.delivered)
        let placement = PendingPlacement(outbox.pending(for: ref), in: feed)
        #expect(placement.atEnd.map(\.id) == [id])
        #expect(placement.before.isEmpty)
    }

    /// One check (#446): a message the computer took while Claude was busy sorts by its send time too. It used to stay
    /// at the end, below newer messages (stamped 18:24, shown under 21:52).
    @Test func aSentMessageSitsAboveNewerRowsLikeADeliveredOne() throws {
        let feed = feed([try row("older", after: -20), try row("newer", after: 10)])
        let (outbox, id) = outbox(.sent)
        let placement = PendingPlacement(outbox.pending(for: ref), in: feed)
        #expect(placement.before["newer"]?.map(\.id) == [id])
        #expect(placement.atEnd.isEmpty)
    }

    @Test(arguments: [PendingMessage.State.queued(waitingFor: nil), .sending, .failed("no")])
    func aMessageThatIsNotInTheChatYetStaysAtTheEnd(state: PendingMessage.State) throws {
        let feed = feed([try row("newer", after: 10)])
        let (outbox, id) = outbox(state)
        let placement = PendingPlacement(outbox.pending(for: ref), in: feed)
        #expect(placement.atEnd.map(\.id) == [id])
        #expect(placement.before.isEmpty)
    }
}
