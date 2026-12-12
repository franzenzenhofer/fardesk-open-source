import FardeskClient
import FardeskFixtures
import FardeskModels
import Foundation
import Testing

@testable import FardeskStore

/// A message the computer holds back until the owner answers its cold question (#239): the question's row lists it by the
/// client message id, held while open and not sent after "Don't send".
struct OutboxHeldTests {
    private let ref = SessionRef(machineID: UUID(), sessionID: "s1")
    private let tapped = Date(timeIntervalSince1970: 1_800_000_000)
    private let reason = "You chose not to send it: the chat was idle for 3 h and sending it would read 150k tokens again."

    /// The daemon's cold question `requestId`, asked `after` seconds after the tap, listing `messages` (JSON).
    private func question(_ requestId: String, after seconds: TimeInterval, state: String, messages: String?) throws -> Activity {
        let ts = Date.ISO8601FormatStyle(includingFractionalSeconds: true).format(tapped.addingTimeInterval(seconds))
        let listed = messages.map { #","messages":\#($0)"# } ?? ""
        let json = #"""
        {"kind":"dialog","id":"req-\#(requestId)","ts":"\#(ts)","requestId":"\#(requestId)","dialogKind":"cold_resume_quota",
         "payload":{"askedBy":"fardesk"},"choices":["resume","discard"],"state":"\#(state)"\#(listed)}
        """#
        return try FardeskJSON.makeDecoder().decode(Activity.self, from: Data(json.utf8))
    }

    private func held(_ id: String) -> String { #"[{"clientMessageId":"\#(id)","state":"held"}]"# }

    /// A message the app handed to the computer: sending, its client message id returned too.
    private func handed(_ outbox: inout Outbox, text: String = "Run the tests again.") -> (UUID, String) {
        let id = outbox.add(OutgoingMessage(text: text), to: ref, kind: .reply, at: tapped)
        _ = outbox.startAttempt(id, at: tapped)
        return (id, outbox.message(id)?.clientMessageId ?? "")
    }

    @Test func aHeldMessageWaitsForTheAnswerThenGoesOutAndArrives() throws {
        var outbox = Outbox()
        let (id, clientID) = handed(&outbox)
        outbox.reconcile(ref, rows: [try question("r1", after: 1, state: "pending", messages: held(clientID))])
        #expect(outbox.message(id)?.state == .held)
        #expect(outbox.message(id)?.computerTookItAt != nil, "the computer has it")
        #expect(outbox.message(id)?.statusLabel == "Waiting for your answer")
        // The answer to the send comes after the row: it does not turn the wait into "the computer has it".
        outbox.computerTook(id, waitsForTurn: true)
        #expect(outbox.message(id)?.state == .held)
        // Resume: the question is answered, the message goes out.
        outbox.reconcile(ref, rows: [try question("r1", after: 1, state: "answered", messages: held(clientID))])
        #expect(outbox.message(id)?.state == .sent)
        let row = try Fixtures.userRow("Run the tests again.", id: "u1", at: tapped.addingTimeInterval(9))
        outbox.reconcile(ref, rows: [try question("r1", after: 1, state: "answered", messages: held(clientID)), row])
        #expect(outbox.message(id) == nil && outbox.isDelivered(rowID: "u1"), "Claude got it")
    }

    @Test func dontSendEndsInNotSentWithTheComputersReasonAndATapSendsANewMessage() throws {
        var outbox = Outbox()
        let (id, clientID) = handed(&outbox)
        outbox.computerTook(id, waitsForTurn: true)
        let notSent = #"[{"clientMessageId":"\#(clientID)","state":"not_sent","reason":"\#(reason)"}]"#
        let answered = try question("r1", after: 1, state: "answered", messages: notSent)
        outbox.reconcile(ref, rows: [answered])
        let message = try #require(outbox.message(id))
        #expect(message.state == .failed(reason) && message.notSentOnAnswer && message.canRetry)
        #expect(message.deliveryFooter.mark == .failed && message.deliveryFooter.caption == .words("Not sent"))
        // The answer to the send cannot undo it either.
        outbox.computerTook(id, waitsForTurn: false)
        #expect(outbox.message(id)?.state == .failed(reason))
        // Sent again: a new message for the computer, which settled the old id; the old row says nothing about it.
        outbox.prepareResend(id)
        let resent = try #require(outbox.message(id))
        #expect(resent.clientMessageId != clientID && !resent.notSentOnAnswer && resent.computerTookItAt == nil)
        outbox.set(id, .sending)
        outbox.reconcile(ref, rows: [answered])
        #expect(outbox.message(id)?.state == .sending)
    }

    @Test func aReasonlessNotSentGetsPlainWordsAndAPlainFailureIsNotRenewed() throws {
        var outbox = Outbox()
        let (id, clientID) = handed(&outbox)
        let notSent = #"[{"clientMessageId":"\#(clientID)","state":"not_sent"}]"#
        outbox.reconcile(ref, rows: [try question("r1", after: 1, state: "answered", messages: notSent)])
        #expect(outbox.message(id)?.state == .failed(Outbox.notSentOnAnswer))
        #expect(outbox.message(id)?.computerTookItAt != nil, "the computer had it")
        let (other, otherClientID) = handed(&outbox, text: "Something else entirely.")
        outbox.set(other, .failed("refused"))
        outbox.prepareResend(other)
        #expect(outbox.message(other)?.clientMessageId == otherClientID, "a repeat of a plain failure keeps its id")
    }

    @Test func theNewestQuestionDecidesAndOnlyQuestionsAfterTheMessageCount() throws {
        var outbox = Outbox()
        let (id, clientID) = handed(&outbox)
        // Asked again after a failure or a restart: the open one decides.
        let earlier = try question("r1", after: 1, state: "answered", messages: held(clientID))
        let again = try question("r2", after: 5, state: "pending", messages: held(clientID))
        outbox.reconcile(ref, rows: [earlier, again])
        #expect(outbox.message(id)?.state == .held)
        // A question from before the message (minus the clock skew) cannot hold it.
        var fresh = Outbox()
        let (other, otherClientID) = handed(&fresh)
        fresh.reconcile(ref, rows: [try question("r0", after: -120, state: "pending", messages: held(otherClientID))])
        #expect(fresh.message(other)?.state == .sending)
    }

    private func sent(_ id: String, to sessionID: String?) -> String {
        let to = sessionID.map { #","sessionId":"\#($0)""# } ?? ""
        return #"[{"clientMessageId":"\#(id)","state":"sent"\#(to)}]"#
    }

    /// #246, "New conversation": the computer sent the held message into the new chat. The bubble moves there (where the
    /// new chat's first row settles it, once), out of the old chat, and nothing sends it again.
    @Test func newConversationMovesTheHeldMessageIntoTheNewChatWhereItArrivesOnce() throws {
        var outbox = Outbox()
        let (id, clientID) = handed(&outbox)
        outbox.reconcile(ref, rows: [try question("r1", after: 1, state: "pending", messages: held(clientID))])
        #expect(outbox.message(id)?.state == .held && outbox.message(id)?.ref == ref, "before the answer: waiting, in the chat it was typed in")
        let fresh = SessionRef(machineID: ref.machineID, sessionID: "s2")
        let went = try question("r1", after: 1, state: "answered", messages: sent(clientID, to: "s2"))
        #expect(outbox.reconcile(ref, rows: [went]) == [fresh])
        let moved = try #require(outbox.message(id))
        #expect(moved.ref == fresh && moved.state == .sent && moved.clientMessageId == clientID)
        #expect(outbox.pending(for: ref).isEmpty, "the old chat shows it no more")
        #expect(!moved.isQueued && !moved.canRetry, "the app never sends it again itself")
        // The old chat's row read again (a page, a second event) changes nothing.
        #expect(outbox.reconcile(ref, rows: [went]).isEmpty)
        #expect(outbox.pending(for: fresh).count == 1)
        // The new chat's rows: the /clear command, then the message as its first own row.
        let clearRow = try Fixtures.userRow("/clear", id: "c0", at: tapped.addingTimeInterval(5))
        let row = try Fixtures.userRow("Run the tests again.", id: "u1", at: tapped.addingTimeInterval(6))
        outbox.reconcile(fresh, rows: [clearRow, row])
        #expect(outbox.message(id) == nil && outbox.isDelivered(rowID: "u1") && !outbox.isDelivered(rowID: "c0"), "Claude got it, in the new chat")
    }

    /// #246, Resume and the summary: the message went to the same chat; it stays, and its row there settles it.
    @Test func resumeAndSummarySendItToTheSameChatWhereItArrives() throws {
        for sessionID in ["s1", nil] as [String?] {
            var outbox = Outbox()
            let (id, clientID) = handed(&outbox)
            outbox.reconcile(ref, rows: [try question("r1", after: 1, state: "pending", messages: held(clientID))])
            let went = try question("r1", after: 1, state: "answered", messages: sent(clientID, to: sessionID))
            #expect(outbox.reconcile(ref, rows: [went]).isEmpty)
            #expect(outbox.message(id)?.ref == ref && outbox.message(id)?.state == .sent)
            let row = try Fixtures.userRow("Run the tests again.", id: "u1", at: tapped.addingTimeInterval(9))
            outbox.reconcile(ref, rows: [went, row])
            #expect(outbox.message(id) == nil && outbox.isDelivered(rowID: "u1"))
        }
    }

    @Test func anOlderDaemonAnUnknownStateOrAMessageNotHandedOverChangeNothing() throws {
        var outbox = Outbox()
        let (id, clientID) = handed(&outbox)
        outbox.reconcile(ref, rows: [try question("r1", after: 1, state: "pending", messages: nil)])
        #expect(outbox.message(id)?.state == .sending)
        let later = #"[{"clientMessageId":"\#(clientID)","state":"later"}]"#
        outbox.reconcile(ref, rows: [try question("r1", after: 1, state: "pending", messages: later)])
        #expect(outbox.message(id)?.state == .sending)
        // Answered while it was still on its way (no held state seen): the send's own answer decides.
        outbox.reconcile(ref, rows: [try question("r1", after: 1, state: "answered", messages: held(clientID))])
        #expect(outbox.message(id)?.state == .sending)
        let waiting = outbox.add(OutgoingMessage(text: "Not yet sent at all."), to: ref, kind: .reply, at: tapped)
        let waitingID = outbox.message(waiting)?.clientMessageId ?? ""
        outbox.reconcile(ref, rows: [try question("r1", after: 1, state: "pending", messages: held(waitingID))])
        #expect(outbox.message(waiting)?.state == .queued(waitingFor: nil))
    }

    /// #326: "Don't send" reached the phone over the stream, then the first send's call failed late. The refusal stays and
    /// nothing is planned to go out again.
    @MainActor @Test func aLateSendErrorKeepsTheDontSendAnswer() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, machines) = try await sandbox.startedModelWithDeadMachines(["Studio"])
            model.apply(try Fixtures.event("helloWithSessions"), from: machines[0].id)
            let chat = SessionRef(machineID: machines[0].id, sessionID: "s1")
            let id = model.outbox.add(OutgoingMessage(text: "Run the tests again."), to: chat, kind: .reply, at: tapped)
            let attempt = model.outbox.startAttempt(id, at: tapped)
            let pending = try #require(model.outbox.message(id))
            let notSent = #"[{"clientMessageId":"\#(pending.clientMessageId)","state":"not_sent","reason":"\#(reason)"}]"#
            model.outbox.reconcile(chat, rows: [try question("r1", after: 1, state: "answered", messages: notSent)])
            let end = SendAttemptEnd(attempt: attempt, started: tapped, wentToBackground: false)
            await model.sendFailed(FardeskAPIError.transport(URLError(.timedOut)), pending, end)
            let after = try #require(model.outbox.message(id))
            #expect(after.state == .failed(reason) && after.notSentOnAnswer, "the owner's answer stays")
            #expect(model.resendTimers[chat] == nil, "nothing goes out again")
            model.stop()
        }
    }
}
