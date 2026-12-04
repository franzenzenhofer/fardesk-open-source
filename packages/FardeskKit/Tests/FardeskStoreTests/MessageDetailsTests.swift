import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The details screen of a message (#186): every state of an own message, a row from the transcript, an answer.
@Suite("The details screen of a message: each step with its time, the reason while it waits or failed")
struct MessageDetailsTests {
    static let tapped = Date(timeIntervalSince1970: 1_800_000_000)
    static let lastTry = tapped.addingTimeInterval(60)
    static let tookIt = tapped.addingTimeInterval(65)
    static let rowTime = tapped.addingTimeInterval(70)
    static let now = tapped.addingTimeInterval(180)
    static let ref = SessionRef(machineID: UUID(), sessionID: "s")

    /// An outbox message brought into `state` the way the outbox does it: `attempts` starts, then the failure, then the state.
    static func own(_ state: PendingMessage.State, attempts: Int = 0, failure: SendFailure? = nil) -> MessageDetailsFacts {
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "hello there"), to: ref, kind: .reply, at: tapped)
        for _ in 0..<attempts { _ = outbox.startAttempt(id, at: lastTry) }
        if let failure { outbox.noteFailure(id, failure) }
        outbox.set(id, state, at: tookIt)
        return .outbox(OutboxFacts(outbox.message(id)!, machine: "Studio"))
    }

    /// A message this app sent that arrived as a transcript row; `answered`: the send's answer came before the row.
    static func arrived(answered: Bool) throws -> MessageDetailsFacts {
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "hello there"), to: ref, kind: .reply, at: tapped)
        _ = outbox.startAttempt(id, at: lastTry)
        if answered { outbox.set(id, .sent, at: tookIt) }
        outbox.reconcile(ref, rows: [try Fixtures.userRow("hello there", id: "row", at: rowTime)])
        return .transcript(writtenAt: rowTime, gotIt: true, record: outbox.record(rowID: "row"), machine: "Studio")
    }

    /// Every row as "label: value or relative time", sections in order.
    static func lines(_ details: MessageDetails) -> [String] {
        details.sections.flatMap(\.rows).map { row in
            let shown = row.value ?? row.relative
            return shown.map { "\(row.label): \($0)" } ?? row.label
        }
    }

    private static let queued = ["Computer: Studio", "Queued: 3m ago"]

    private static let ownTable: [(name: String, facts: MessageDetailsFacts, lines: [String])] = [
        ("waits for its computer", own(.queued(waitingFor: "Studio"), attempts: 1, failure: .noAnswer), queued + [
            "Last try: 2m ago", "Reason: Waiting for Studio", "Last error: no answer from the computer, temporary", "Attempts: 1",
            "Retry: When Studio answers",
        ]),
        ("behind the message above", own(.queued(waitingFor: PendingMessage.afterEarlier)), queued + [
            "Reason: After the message above", "Retry: After the message above",
        ]),
        ("the chat resumes first", own(.queued(waitingFor: PendingMessage.resumingChat)), queued + [
            "Reason: Resuming the chat...", "Retry: Once the chat runs again",
        ]),
        ("held for an answer", own(.queued(waitingFor: AppModel.waitingForAnswer)), queued + [
            "Reason: Waiting for your answer", "Retry: After your answer",
        ]),
        ("temporary error, slow link: still sending", own(.queued(waitingFor: PendingMessage.slowLink), attempts: 2, failure: .timeout), queued + [
            "Sending: 2m ago", "Reason: Waiting for a better connection", "Last error: timeout, temporary", "Attempts: 2",
            "Retry: Queued: it goes again by itself",
        ]),
        ("temporary error, trouble on the computer", own(.queued(waitingFor: PendingMessage.tryingAgain), attempts: 2,
                                                          failure: .serverTrouble(status: 503, code: nil)), queued + [
            "Sending: 2m ago", "Reason: Waiting for another try", "Last error: trouble on the computer, status 503, temporary",
            "Attempts: 2", "Retry: Queued: it goes again by itself",
        ]),
        ("the blink before the first send", own(.queued(waitingFor: nil)), queued),
        ("sending", own(.sending, attempts: 1), queued + ["Sending: 2m ago"]),
        ("the computer has it, Claude is busy", own(.sent, attempts: 1), queued + ["Sent to the computer: 1m ago"]),
        ("the computer put it into the session", own(.delivered, attempts: 1), queued + ["Sent to the computer: 1m ago"]),
        ("failed for good: refused", own(.failed("refused: bad request"), attempts: 1, failure: .refused(status: 400, code: "bad_request")),
         queued + [
            "Last try: 2m ago", "Not sent", "Reason: refused: bad request", "Last error: refused with status 400 bad_request, permanent",
            "Attempts: 1", "Retry: None: a tap on the message tries again",
         ]),
        ("failed for good: trouble five times", own(.failed("server trouble"), attempts: 5, failure: .serverTrouble(status: 503, code: nil)),
         queued + [
            "Last try: 2m ago", "Not sent", "Reason: server trouble", "Last error: trouble on the computer, status 503, permanent",
            "Attempts: 5", "Retry: None: a tap on the message tries again",
         ]),
        ("cancelled by the owner", own(.failed("you cancelled the upload"), attempts: 1, failure: .cancelled), queued + [
            "Last try: 2m ago", "Not sent", "Reason: you cancelled the upload", "Last error: cancelled by the owner", "Attempts: 1",
            "Retry: None: a tap on the message sends it again",
        ]),
        ("failed before any attempt", own(.failed("The chat could not be resumed")), queued + [
            "Not sent", "Reason: The chat could not be resumed", "Retry: None: a tap on the message tries again",
        ]),
        ("held on the computer for the owner's answer (#239)", own(.held, attempts: 1), queued + [
            "Sent to the computer: 1m ago", "Reason: \(OwnReason.heldReason)", "Attempts: 1", "Retry: After your answer",
        ]),
        ("not sent on the owner's answer (#239)", notSentOnAnswer(), queued + [
            "Sent to the computer: 1m ago", "Not sent", "Reason: You chose not to send it.", "Attempts: 1",
            "Retry: None: a tap on the message tries again",
        ]),
    ]

    /// Held by the computer, then not sent on the owner's answer: the computer had it, its reason is the reason.
    static func notSentOnAnswer() -> MessageDetailsFacts {
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "hello there"), to: ref, kind: .reply, at: tapped)
        _ = outbox.startAttempt(id, at: lastTry)
        outbox.set(id, .held, at: tookIt)
        outbox.set(id, .failed("You chose not to send it."))
        return .outbox(OutboxFacts(outbox.message(id)!, machine: "Studio"))
    }

    @Test("Every state of an own message on its way", arguments: ownTable.indices)
    func everyOwnState(_ index: Int) {
        let row = Self.ownTable[index]
        let details = MessageDetails(row.facts, now: Self.now)
        #expect(Self.lines(details) == row.lines, "\(row.name)")
        #expect(details.title == MessageDetails.ownTitle)
        #expect(details.note == nil)
        #expect(details.sections.flatMap(\.rows).allSatisfy { $0.mark != nil }, "every row of an own message has the slot")
    }

    @Test func aMessageClaudeGotShowsEveryStepWithItsTime() throws {
        let details = MessageDetails(try Self.arrived(answered: true), now: Self.now)
        #expect(Self.lines(details) == Self.queued + ["Sent to the computer: 1m ago", "Claude got it: 1m ago"])
        #expect(details.sections.flatMap(\.rows).last?.mark == .claudeGotIt)
        #expect(details.note == nil)
    }

    @Test func aRowThatCameBeforeTheSendsAnswerSaysTheComputerStepIsNotKnown() throws {
        let details = MessageDetails(try Self.arrived(answered: false), now: Self.now)
        #expect(Self.lines(details) == Self.queued + ["Sent to the computer: not known", "Claude got it: 1m ago"])
    }

    @Test func aRowFromTheTranscriptWithNothingKnownSaysSoAndGuessesNothing() {
        let facts = MessageDetailsFacts.transcript(writtenAt: Self.rowTime, gotIt: false, record: nil, machine: "Studio")
        let details = MessageDetails(facts, now: Self.now)
        #expect(Self.lines(details) == ["Computer: Studio", "Queued: not known", "Sent to the computer: not known", "In the chat: 1m ago"])
        #expect(details.note == MessageDetails.unknownWay)
        #expect(details.sections.flatMap(\.rows).last?.mark == DeliveryFooter.Mark.none, "no mark the footer does not show")
    }

    @Test func theMarksAreTheFootersAndOnlyAFailedMessageIsRed() {
        let failed = MessageDetails(Self.own(.failed("no route"), attempts: 1, failure: .noAnswer), now: Self.now).sections[0].rows
        #expect(failed.map(\.mark) == [DeliveryFooter.Mark.none, .queued, DeliveryFooter.Mark.none, .failed])
        #expect(failed.map(\.isFailure) == [false, false, false, true])
        let sending = MessageDetails(Self.own(.sending, attempts: 1), now: Self.now).sections[0].rows
        #expect(sending.last?.mark == .sending)
        let sent = MessageDetails(Self.own(.sent, attempts: 1), now: Self.now).sections[0].rows
        #expect(sent.last?.mark == .computerHasIt && sent.allSatisfy { !$0.isFailure })
    }

    @Test func theRelativeTimesFollowNowAndKeepTheirMoment() {
        let facts = Self.own(.sent, attempts: 1)
        let early = MessageDetails(facts, now: Self.tapped.addingTimeInterval(5))
        let late = MessageDetails(facts, now: Self.tapped.addingTimeInterval(7_200))
        #expect(early.sections[0].rows[1].relative == "just now")
        #expect(late.sections[0].rows[1].relative == "2h ago")
        #expect(early.sections[0].rows[1].time == Self.tapped && late.sections[0].rows[1].time == Self.tapped)
    }
}
