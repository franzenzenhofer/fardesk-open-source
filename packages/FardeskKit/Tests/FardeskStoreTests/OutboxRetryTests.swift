import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// M29, M34, H3: which rows count as a message arriving, the order of one chat's messages, and the automatic resend.
struct OutboxHandoverTests {
    private let ref = SessionRef(machineID: UUID(), sessionID: "s1")
    private let sentAt = Date(timeIntervalSince1970: 1_800_000_000)

    @Test func aMessageThatNeverLeftTheDeviceIsNotMatchedToANearbyRow() throws {
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "deploy it now please"), to: ref, kind: .reply, at: sentAt)
        let row = try Fixtures.userRow("deploy it now please", id: "u1", at: sentAt.addingTimeInterval(2))
        outbox.reconcile(ref, rows: [row])
        #expect(outbox.message(id) != nil && !outbox.isDelivered(rowID: "u1"), "queued: it was never sent")
        outbox.set(id, .failed("refused"))
        outbox.reconcile(ref, rows: [row])
        #expect(outbox.message(id) != nil && !outbox.isDelivered(rowID: "u1"), "failed: the daemon refused it")
        outbox.set(id, .delivered)
        outbox.reconcile(ref, rows: [row])
        #expect(outbox.message(id) == nil && outbox.isDelivered(rowID: "u1"), "handed over: the row is it")
    }

    @Test func aVeryShortTextMustEqualTheRowItArrivesAs() throws {
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "ok"), to: ref, kind: .reply, at: sentAt)
        outbox.set(id, .sending)
        let other = try Fixtures.userRow("looks ok to me, go on", id: "other", at: sentAt.addingTimeInterval(1))
        outbox.reconcile(ref, rows: [other])
        #expect(outbox.message(id) != nil && !outbox.isDelivered(rowID: "other"), "'ok' inside somebody's sentence is not our 'ok'")
        let ours = try Fixtures.userRow(" ok\n", id: "ours", at: sentAt.addingTimeInterval(2))
        outbox.reconcile(ref, rows: [other, ours])
        #expect(outbox.message(id) == nil && outbox.isDelivered(rowID: "ours"))
    }

    @Test func aMessageDoesNotOvertakeAnEarlierOneOfTheSameChatThatWaitsForItsMachine() {
        var outbox = Outbox()
        let first = outbox.add(OutgoingMessage(text: "picture"), to: ref, kind: .reply, at: sentAt)
        let second = outbox.add(OutgoingMessage(text: "and the text"), to: ref, kind: .reply, at: sentAt)
        let elsewhere = outbox.add(OutgoingMessage(text: "other chat"), to: SessionRef(machineID: ref.machineID, sessionID: "s2"), kind: .reply, at: sentAt)
        #expect(!outbox.isBehindWaitingMessage(second, holdLabel: "your answer"), "nothing waits yet")
        outbox.set(first, .queued(waitingFor: "Studio"))
        #expect(outbox.isBehindWaitingMessage(second, holdLabel: "your answer"))
        #expect(!outbox.isBehindWaitingMessage(first, holdLabel: "your answer"), "the waiting one itself goes first")
        #expect(!outbox.isBehindWaitingMessage(elsewhere, holdLabel: "your answer"), "other chats are independent")
        outbox.set(first, .queued(waitingFor: "your answer"))
        #expect(!outbox.isBehindWaitingMessage(second, holdLabel: "your answer"), "a hold for an answer releases in order by itself")
    }

    /// M33: after the coordinator took the prompt, a retry sends the files to the new session and never asks again.
    @Test func afterTheCoordinatorTookThePromptOnlyTheFilesAreLeftToSend() {
        var outbox = Outbox()
        let pendingRef = SessionRef.pendingCoordinator(on: ref.machineID)
        let file = OutgoingAttachment(source: .data(Data("png".utf8)), mediaType: "image/png", filename: "a.png")
        let id = outbox.add(OutgoingMessage(text: "what needs me?", attachments: [file]), to: pendingRef, kind: .coordinator, at: sentAt)
        #expect(outbox.message(id)?.messageToUpload.text == "what needs me?")

        outbox.markAsked(id, session: ref)

        let after = outbox.message(id)
        #expect(after?.ref == ref && after?.kind == .reply, "the message belongs to the session the ask started")
        #expect(after?.coordinatorAsked == true)
        #expect(after?.messageToUpload.text == OutgoingMessage.attachmentsOnlyText && after?.messageToUpload.attachments.count == 1)
        #expect(outbox.pending(for: pendingRef).isEmpty)
    }

    @Test func forgettingAMachineDropsOnlyItsMessages() {
        var outbox = Outbox()
        let other = SessionRef(machineID: UUID(), sessionID: "s1")
        outbox.add(OutgoingMessage(text: "a"), to: ref, kind: .reply, at: sentAt)
        let kept = outbox.add(OutgoingMessage(text: "b"), to: other, kind: .reply, at: sentAt)
        outbox.removeAll(on: ref.machineID)
        #expect(outbox.messages.map(\.id) == [kept])
    }
}

