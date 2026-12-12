import FardeskModels
import Foundation
import Testing

@testable import FardeskStore

/// A message that moves to the chat it turned out to belong to keeps everything it had (SFO-16).
struct OutboxMoveTests {
    @Test func aFailedMessageKeepsItsFailureContextWhenItMoves() {
        let machineID = UUID()
        let temporary = SessionRef(machineID: machineID, sessionID: "new-1")
        let real = SessionRef(machineID: machineID, sessionID: "s1")
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "Run the tests."), to: temporary, kind: .reply, at: Date())
        let context = FailureContext(
            failureId: "f-1", machineID: machineID, machineName: "Studio", action: "send the message", reason: "It ended.",
            surface: .message, chatID: temporary.sessionID)
        outbox.set(id, .failed("It ended."), failure: context)
        outbox.move(id, to: real)
        #expect(outbox.message(id)?.ref == real)
        #expect(outbox.message(id)?.failure == context, "Report and Try again stay after the move")
    }
}
