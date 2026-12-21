import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// A message at one check that the transcript never shows must not stay there for hours (#446).
struct SentWatchdogTests {
    private let ref = SessionRef(machineID: UUID(), sessionID: "s")
    private let tookIt = Date(timeIntervalSince1970: 1_800_000_000)

    private func outbox(_ state: PendingMessage.State = .sent) -> (Outbox, UUID) {
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "please stop and do the other thing"), to: ref, kind: .reply, at: tookIt)
        outbox.set(id, state, at: tookIt)
        return (outbox, id)
    }

    private func lost(_ status: SessionStatus?, after seconds: TimeInterval, state: PendingMessage.State = .sent) -> Bool {
        let (outbox, id) = outbox(state)
        let message = outbox.message(id)!
        return SentWatchdog.isLost(message, chat: status, now: tookIt.addingTimeInterval(seconds))
    }

    @Test(arguments: [SessionStatus.idle, .waiting, .ended])
    func aChatThatStoppedWorkingFailsItAfterTheGrace(status: SessionStatus) {
        #expect(!lost(status, after: SentWatchdog.grace - 1))
        #expect(lost(status, after: SentWatchdog.grace))
    }

    @Test func aWorkingChatKeepsItUntilTheCeiling() {
        #expect(!lost(.working, after: SentWatchdog.ceiling - 1))
        #expect(lost(.working, after: SentWatchdog.ceiling))
    }

    @Test func anUnknownChatKeepsItUntilTheCeiling() {
        #expect(!lost(nil, after: SentWatchdog.grace + 5))
        #expect(!lost(.unknown, after: SentWatchdog.grace + 5))
        #expect(lost(nil, after: SentWatchdog.ceiling))
    }

    @Test(arguments: [PendingMessage.State.delivered, .sending, .failed("x"), .held])
    func onlyAMessageAtOneCheckIsWatched(state: PendingMessage.State) {
        #expect(!lost(.idle, after: SentWatchdog.ceiling * 2, state: state))
    }

    @Test func theOutboxFailsTheLostMessageWithAReasonAndKeepsItForTryAgain() {
        var (outbox, id) = outbox()
        let now = tookIt.addingTimeInterval(SentWatchdog.grace + 1)
        #expect(outbox.failLostSent(for: ref, chat: .working, now: now).isEmpty)
        #expect(outbox.message(id)?.state == .sent)
        #expect(outbox.failLostSent(for: ref, chat: .idle, now: now) == [id])
        #expect(outbox.message(id)?.state == .failed(SentWatchdog.reason))
        #expect(outbox.message(id)?.canRetry == true)
        #expect(!outbox.hasSent)
    }

    @Test func aMessageWhoseRowArrivedIsNotFailed() throws {
        var (outbox, id) = outbox()
        let row = try Fixtures.userRow("please stop and do the other thing", id: "u1", at: tookIt.addingTimeInterval(5))
        outbox.reconcile(ref, rows: [row])
        #expect(outbox.message(id) == nil)
        #expect(outbox.failLostSent(for: ref, chat: .idle, now: tookIt.addingTimeInterval(SentWatchdog.ceiling)).isEmpty)
    }

    @Test func otherChatsAreLeftAlone() {
        var (outbox, id) = outbox()
        let other = SessionRef(machineID: ref.machineID, sessionID: "other")
        #expect(outbox.failLostSent(for: other, chat: .idle, now: tookIt.addingTimeInterval(SentWatchdog.ceiling)).isEmpty)
        #expect(outbox.message(id)?.state == .sent)
    }

    @Test func aMessageIsAskedAboutAtMostEveryThirtySeconds() {
        var (outbox, id) = outbox()
        #expect(SentWatchdog.shouldAsk(outbox.message(id)!, now: tookIt))
        outbox.noteWatchAsked(id, at: tookIt)
        #expect(!SentWatchdog.shouldAsk(outbox.message(id)!, now: tookIt.addingTimeInterval(SentWatchdog.askInterval - 1)))
        #expect(SentWatchdog.shouldAsk(outbox.message(id)!, now: tookIt.addingTimeInterval(SentWatchdog.askInterval)))
    }

    @Test func onlyAMessageAtOneCheckIsAskedAbout() {
        let (outbox, id) = outbox(.delivered)
        #expect(!SentWatchdog.shouldAsk(outbox.message(id)!, now: tookIt))
    }

    @Test func aComputerThatWatchesTheMessageIsNotGuessedAtByTime() {
        var (outbox, id) = outbox()
        outbox.noteComputerAnswer(id, QueuedMessageStatus(state: .queued))
        let message = outbox.message(id)!
        #expect(!SentWatchdog.isLost(message, chat: .idle, now: tookIt.addingTimeInterval(SentWatchdog.grace + 1)))
        #expect(SentWatchdog.isLost(message, chat: .idle, now: tookIt.addingTimeInterval(SentWatchdog.ceiling)))
    }

    @Test func aDeliveredAnswerTurnsItIntoADeliveredMessage() {
        var (outbox, id) = outbox()
        outbox.noteComputerAnswer(id, QueuedMessageStatus(state: .delivered))
        #expect(outbox.message(id)?.state == .delivered)
    }

    @Test func theAnswerDecodesTolerantly() throws {
        let lost = #"{"ok":true,"state":"lost","reason":"the chat did not read it","failureId":"f1","extra":1}"#
        let answer = try FardeskJSON.makeDecoder().decode(QueuedMessageStatus.self, from: Data(lost.utf8))
        #expect(answer == QueuedMessageStatus(state: .lost, reason: "the chat did not read it", failureId: "f1"))
        let future = try FardeskJSON.makeDecoder().decode(QueuedMessageStatus.self, from: Data(#"{"ok":true,"state":"later"}"#.utf8))
        #expect(future.state == .unknown)
    }

    /// A message the app kept on disk is only waiting or failed: one the computer took is not kept (OutboxKeeper), so
    /// there is no one-check message after a restart to watch.
    @MainActor @Test func aSentMessageIsNotKeptOnDisk() {
        let (outbox, _) = outbox()
        let (index, _) = OutboxKeeper.index(of: outbox.messages, limit: OutboxKeeper.byteLimit, onDisk: [:])
        #expect(index.records.isEmpty)
    }
}

/// A message the watchdog calls lost with no computer answer still offers Fix it (#552): its failure context has no
/// record, but maps to the message itself and its ways include the Fix it control.
@MainActor
struct SentWatchdogFixItTests {
    @Test func aLostOneCheckMessageCarriesAFailureWhoseFixItIsThatMessage() async throws {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20)))
        model.demoActionsAllowed = true
        await model.start()
        defer { model.endDemo() }
        let idle: (SessionSummary) -> Bool = { $0.status == .idle && $0.can(.message) }
        let machine = try #require(model.state.machines.first { $0.sessions.contains(where: idle) })
        let session = try #require(machine.sessions.first(where: idle))
        let ref = SessionRef(machineID: machine.id, sessionID: session.id)
        // Past the ceiling: lost whatever the chat does, with no status response from the computer.
        let tookIt = Date().addingTimeInterval(-SentWatchdog.ceiling - 5)
        let id = model.outbox.add(OutgoingMessage(text: "one check"), to: ref, kind: .reply, at: tookIt)
        model.outbox.set(id, .sent, at: tookIt)
        model.checkSentMessages(ref)
        let message = try #require(model.outbox.message(id))
        #expect(message.state == .failed(SentWatchdog.reason) && message.canRetry)
        let failure = try #require(message.failure)
        #expect(failure.failureId == nil, "the watchdog wrote no record")
        #expect(failure.surface == .message && failure.chat == ref)
        #expect(model.failureWays(for: failure).contains(.fixIt))
        #expect(model.repairTarget(for: failure) == .message(ref, id))
    }
}
