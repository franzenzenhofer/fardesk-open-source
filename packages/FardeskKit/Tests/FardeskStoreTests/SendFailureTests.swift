import FardeskClient
import FardeskModels
import Foundation
import Testing

@testable import FardeskStore

@Suite("Which send errors are temporary, which permanent, and what the event says (#185, #230)")
struct SendFailureTests {
    private static func server(_ status: Int, _ code: ErrorCode) -> FardeskAPIError {
        .server(status: status, response: ErrorResponse(error: ErrorBody(code: code, message: "words of the computer")))
    }

    private static func transport(_ code: URLError.Code) -> FardeskAPIError { .transport(URLError(code)) }

    /// Every error the outbox meets, the failure it is, and its class on the first attempt.
    private static let errors: [(error: any Error, failure: SendFailure, next: SendFailure.Next)] = [
        (transport(.timedOut), .timeout, .tryAgain),
        (transport(.networkConnectionLost), .linkLost, .tryAgain),
        (transport(.notConnectedToInternet), .linkLost, .tryAgain),
        (transport(.dataNotAllowed), .linkLost, .tryAgain),
        (transport(.cannotConnectToHost), .noAnswer, .tryAgain),
        (transport(.cannotFindHost), .noAnswer, .tryAgain),
        (server(503, .machineOffline), .computerOffline, .tryAgain),
        (server(500, .internal), .serverTrouble(status: 500, code: "internal"), .tryAgain),
        (server(503, .tailscaleUnavailable), .serverTrouble(status: 503, code: "tailscale_unavailable"), .tryAgain),
        (server(429, .rateLimited), .serverTrouble(status: 429, code: "rate_limited"), .tryAgain),
        (server(400, .invalidRequest), .refused(status: 400, code: "invalid_request"), .giveUp),
        (server(404, .notFound), .refused(status: 404, code: "not_found"), .giveUp),
        (server(409, .conflict), .refused(status: 409, code: "conflict"), .giveUp),
        (server(401, .unauthorized), .refused(status: 401, code: "unauthorized"), .giveUp),
        (FardeskAPIError.decoding("HTTP 502 without a contract error body"), .unreadableAnswer, .giveUp),
        (FardeskAPIError.insecureAddress(URL(string: "https://example.com")!), .notOnTailnet, .giveUp),
        (CocoaError(.fileReadNoSuchFile), .unreadableFile, .giveUp),
        // A link error that no client wrapped is still a link error (SFO-11), not a file that cannot be read.
        (URLError(.timedOut), .timeout, .tryAgain),
        (URLError(.networkConnectionLost), .linkLost, .tryAgain),
        (URLError(.cancelled), .cancelled, .giveUp),
        (CancellationError(), .cancelled, .giveUp),
    ]

    @Test("Each error is one failure with one class", arguments: errors.indices)
    func classes(_ index: Int) {
        let row = Self.errors[index]
        let failure = SendFailure(row.error)
        #expect(failure == row.failure)
        #expect(failure.next(afterAttempt: 1) == row.next)
    }

    @Test("An error of no known kind is named as unexpected with its code, never as a file that cannot be read")
    func anUnknownErrorIsUnexpected() {
        let error = AppStateError.unknownMachine(UUID())
        let failure = SendFailure(error)
        #expect(failure == .unexpected(code: error.telemetryCode))
        #expect(failure.next(afterAttempt: 1) == .giveUp)
        #expect(failure.words == "an unexpected error, \(error.telemetryCode)")
    }

    @Test("A not-found right after the coordinator started the session is the session still starting")
    func coordinatorSessionStarting() {
        let failure = SendFailure(Self.server(404, .notFound), sessionStarting: true)
        #expect(failure == .sessionStarting && failure.next(afterAttempt: 9) == .tryAgain)
    }

    @Test("A refusal because a dialog is open in the first minutes of a chat is the chat not ready yet: the message waits")
    func aYoungChatAtADialogIsNotFinal() {
        // Seen on a phone (2026-12-02): a new chat showed a notice for its first minute, the first message was refused
        // one second after the start and stayed "Not sent", though the chat was idle a minute later.
        let young = SendFailure(Self.server(409, .conflict), sessionStarting: true)
        #expect(young == .sessionStarting && young.next(afterAttempt: 9) == .tryAgain)
        #expect(young.waitReason(machine: "Studio", machineAnswers: true) == PendingMessage.chatNotReady)
        // The same refusal from a chat that runs for a while is final, with its reason.
        let old = SendFailure(Self.server(409, .conflict))
        #expect(old == .refused(status: 409, code: "conflict") && old.next(afterAttempt: 1) == .giveUp)
        #expect(SendFailure.startWindow == 180)
    }

    @Test("The link is never given up; trouble on the computer is, after five attempts; a refusal at once")
    func attempts() {
        for attempt in [1, 5, 50, 500] {
            #expect(SendFailure.timeout.next(afterAttempt: attempt) == .tryAgain)
            #expect(SendFailure.computerOffline.next(afterAttempt: attempt) == .tryAgain)
        }
        let trouble = SendFailure.serverTrouble(status: 500, code: "internal")
        #expect((1...4).allSatisfy { trouble.next(afterAttempt: $0) == .tryAgain })
        #expect(trouble.next(afterAttempt: SendFailure.serverTroubleAttempts) == .giveUp)
        #expect(SendFailure.chatNotCreated.next(afterAttempt: 1) == .giveUp)
    }

    @Test("A temporary failure waits for the right thing")
    func waitReasons() {
        #expect(SendFailure.timeout.waitReason(machine: "Studio", machineAnswers: true) == PendingMessage.slowLink)
        #expect(SendFailure.linkLost.waitReason(machine: "Studio", machineAnswers: false) == "Studio")
        #expect(SendFailure.computerOffline.waitReason(machine: "Studio", machineAnswers: true) == "Studio")
        #expect(SendFailure.serverTrouble(status: 500, code: nil).waitReason(machine: "Studio", machineAnswers: true) == PendingMessage.tryingAgain)
    }

    @Test("The event names the error, the attempt and what comes next, without text or ids")
    func eventText() {
        let timeout = SendAttemptReport(failure: .timeout, attempt: 2, outcome: .retryQueued, wentToBackground: false)
        #expect(timeout.text == "send the message: failed (timeout), attempt 2, retry queued")
        let offline = SendAttemptReport(failure: .noAnswer, attempt: 1, outcome: .waitsForComputer, wentToBackground: true)
        #expect(offline.text == "send the message: failed (no answer from the computer), attempt 1, waits for the computer, the app was in the background meanwhile")
        let refused = SendAttemptReport(failure: .refused(status: 413, code: "invalid_request"), attempt: 1, outcome: .notSent, wentToBackground: false)
        #expect(refused.text == "send the message: failed (refused with status 413 invalid_request), attempt 1, not sent, no retry")
        let cancelled = SendAttemptReport(failure: .cancelled, attempt: 3, outcome: .cancelled, wentToBackground: false)
        #expect(cancelled.text == "send the message: failed (cancelled by the owner), attempt 3, kept to send again")
        #expect(SendAttemptReport.doneText(attempt: 1, wentToBackground: false) == "send the message: done")
        #expect(SendAttemptReport.doneText(attempt: 3, wentToBackground: true) == "send the message: done, attempt 3, the app was in the background meanwhile")
    }

    @Test("Every failure has its own words")
    func words() {
        let all: [SendFailure] = [
            .timeout, .linkLost, .noAnswer, .computerOffline, .sessionStarting, .serverTrouble(status: 502, code: nil),
            .serverTrouble(status: 500, code: "internal"), .refused(status: 400, code: "invalid_request"), .unreadableAnswer,
            .notOnTailnet, .unreadableFile, .chatNotCreated, .cancelled,
        ]
        #expect(Set(all.map(\.words)).count == all.count)
        #expect(SendFailure.serverTrouble(status: 502, code: nil).words == "trouble on the computer, status 502")
    }
}
