import FardeskClient
import FardeskModels
import Foundation

/// Why one attempt to send a message ended without the computer taking it, and what the outbox does next (chat feel spec
/// 6.3 rule 1, #185). The rule: a temporary error never shows as failed. The message stays "sending" (or waits for its
/// computer, in words) and the outbox sends it again by itself. Only a permanent error ends in "Not sent".
///
/// | Error | Class |
/// |-------|-------|
/// | timeout, link dropped, no answer, computer offline, session still starting | temporary, never given up |
/// | 5xx, 408, 429 from the computer or the hub | temporary for `serverTroubleAttempts` attempts, then permanent |
/// | refused (any other 4xx), unreadable answer, address off the tailnet, unreadable file, chat not created, cancelled, unexpected | permanent |
public enum SendFailure: Equatable, Sendable {
    /// The request ran out of time.
    case timeout
    /// This device has no network, or the link dropped while the request ran.
    case linkLost
    /// The computer (or the hub) could not be reached at all.
    case noAnswer
    /// The hub says the computer is offline.
    case computerOffline
    /// The session is not ready yet: it is not listed on its computer yet, or it still waits at a dialog of its terminal.
    case sessionStarting
    /// The computer or the hub answered with a passing trouble: a 5xx, 408 or 429.
    case serverTrouble(status: Int, code: String?)
    /// The computer refused the message (any other 4xx).
    case refused(status: Int, code: String)
    /// The answer is not what the contract promises.
    case unreadableAnswer
    /// The address is not inside the tailnet: Fardesk never asks it.
    case notOnTailnet
    /// A file of the message could not be read on this device.
    case unreadableFile
    /// The chat this message is the first of could not be created.
    case chatNotCreated
    /// The owner cancelled the upload.
    case cancelled
    /// An error of no kind above (a machine that is no longer paired, its token gone): its domain and code.
    case unexpected(code: String)

    /// What the outbox does after an attempt that ended this way.
    public enum Next: Equatable, Sendable {
        case tryAgain
        case giveUp
    }

    /// How long after its start a chat counts as starting: a refusal because a dialog is open is then not final, also
    /// before the computer lists the dialog (the agent shows notices at its start that close by themselves; seen on a
    /// phone, 2026-12-02). An older chat counts only while it is listed as waiting at its terminal.
    public static let startWindow: TimeInterval = 180

    /// A computer or hub that answers with trouble this many times in a row is not passing trouble: the message fails.
    public static let serverTroubleAttempts = 5

    public init(_ error: any Error, sessionStarting: Bool = false) {
        if error is CancellationError || (error as? URLError)?.code == .cancelled {
            self = .cancelled
            return
        }
        if let urlError = error as? URLError {
            self = Self.transport(urlError.code)
            return
        }
        if error is CocoaError {
            self = .unreadableFile
            return
        }
        guard let api = error as? FardeskAPIError else {
            // Named as what it is, so a report never blames a file for an error of another kind.
            self = .unexpected(code: error.telemetryCode)
            return
        }
        switch api {
        case .transport(let urlError): self = Self.transport(urlError.code)
        case .server(let status, let response): self = Self.server(status, response.error.code, sessionStarting: sessionStarting)
        case .insecureAddress: self = .notOnTailnet
        case .decoding: self = .unreadableAnswer
        }
    }

    private static func transport(_ code: URLError.Code) -> SendFailure {
        switch code {
        case .timedOut: .timeout
        // The last one: the system's refusal while the tunnel comes back (`TunnelRefusal`); nothing was sent.
        case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed, .internationalRoamingOff, .callIsActive,
             .appTransportSecurityRequiresSecureConnection: .linkLost
        default: .noAnswer
        }
    }

    private static func server(_ status: Int, _ code: ErrorCode, sessionStarting: Bool) -> SendFailure {
        if code == .machineOffline { return .computerOffline }
        // Not listed yet, or still at a notice of its start: both pass, the message waits.
        if code == .notFound || code == .conflict, sessionStarting { return .sessionStarting }
        if status >= 500 || status == 408 || status == 429 { return .serverTrouble(status: status, code: code.rawValue) }
        return .refused(status: status, code: code.rawValue)
    }

    /// The rule: `attempt` counts from 1 and includes the attempt that just ended.
    public func next(afterAttempt attempt: Int) -> Next {
        switch self {
        case .timeout, .linkLost, .noAnswer, .computerOffline, .sessionStarting: .tryAgain
        case .serverTrouble: attempt < Self.serverTroubleAttempts ? .tryAgain : .giveUp
        case .refused, .unreadableAnswer, .notOnTailnet, .unreadableFile, .chatNotCreated, .cancelled, .unexpected: .giveUp
        }
    }

    /// The error in a few words, for a report: no message text, no ids.
    public var words: String {
        switch self {
        case .timeout: "timeout"
        case .linkLost: "the link dropped"
        case .noAnswer: "no answer from the computer"
        case .computerOffline: "the computer is offline"
        case .sessionStarting: "the new session is not ready yet"
        case .serverTrouble(let status, let code?): "trouble on the computer, status \(status) \(code)"
        case .serverTrouble(let status, nil): "trouble on the computer, status \(status)"
        case .refused(let status, let code): "refused with status \(status) \(code)"
        case .unreadableAnswer: "an answer the app cannot read"
        case .notOnTailnet: "an address outside the tailnet"
        case .unreadableFile: "a file that cannot be read"
        case .chatNotCreated: "the chat could not be created"
        case .cancelled: "cancelled by the owner"
        case .unexpected(let code): "an unexpected error, \(code)"
        }
    }

    /// What a temporary failure waits for, in the words of `PendingMessage`: a link problem while the computer answers
    /// goes again at once (it shows as sending), one while it does not waits for the computer by name.
    func waitReason(machine: String, machineAnswers: Bool) -> String {
        switch self {
        case .timeout, .linkLost, .noAnswer: machineAnswers ? PendingMessage.slowLink : machine
        case .serverTrouble: PendingMessage.tryingAgain
        case .sessionStarting: PendingMessage.chatNotReady
        default: machine
        }
    }
}

/// One failed attempt as the "ui" event reports it (#230): the error in words, the attempt, and what happens next.
public struct SendAttemptReport: Equatable, Sendable {
    /// What happens to the message after the attempt.
    public enum Outcome: Equatable, Sendable {
        /// Goes again by itself after a short wait.
        case retryQueued
        /// Goes again when its computer is back (a stream, the hub or any call says so).
        case waitsForComputer
        /// Failed for good: "Not sent", a tap tries again.
        case notSent
        /// The owner cancelled it: it stays, a tap sends it again.
        case cancelled
    }

    public let failure: SendFailure
    public let attempt: Int
    public let outcome: Outcome
    /// The app went to the background while the attempt ran: the time of the event then includes time the app slept.
    public let wentToBackground: Bool

    public init(failure: SendFailure, attempt: Int, outcome: Outcome, wentToBackground: Bool) {
        self.failure = failure
        self.attempt = attempt
        self.outcome = outcome
        self.wentToBackground = wentToBackground
    }

    /// "send the message: failed (timeout), attempt 2, retry queued".
    public var text: String {
        let next = switch outcome {
        case .retryQueued: "retry queued"
        case .waitsForComputer: "waits for the computer"
        case .notSent: "not sent, no retry"
        case .cancelled: "kept to send again"
        }
        let background = wentToBackground ? ", the app was in the background meanwhile" : ""
        return "send the message: failed (\(failure.words)), attempt \(attempt), \(next)\(background)"
    }

    /// "send the message: done", with the attempt when it took more than one.
    public static func doneText(attempt: Int, wentToBackground: Bool) -> String {
        let tries = attempt > 1 ? ", attempt \(attempt)" : ""
        return "send the message: done\(tries)\(wentToBackground ? ", the app was in the background meanwhile" : "")"
    }
}
