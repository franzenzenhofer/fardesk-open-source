import FardeskModels
import Foundation

/// A message the computer answered `queued` shows one grey check and waits for its chat's current turn. When the chat's
/// transcript never shows it, it must not stay at one check for hours (#446): once the chat stopped working (idle,
/// waiting, ended) and a short grace passed, or at the latest after a ceiling, it becomes "Not sent" with Try again.
public enum SentWatchdog {
    /// The wait after the computer took the message before a chat that is no longer working proves it lost.
    public static let grace: TimeInterval = 60
    /// The longest a message may stay at one check, whatever its chat does.
    public static let ceiling: TimeInterval = 600
    /// How often the app looks while it is active.
    public static let checkInterval: Duration = .seconds(15)
    public static let reason = "the chat did not take it"

    /// The least time between two questions to the computer about one message.
    public static let askInterval: TimeInterval = 30

    /// True when the app may ask the computer now what became of the message.
    public static func shouldAsk(_ message: PendingMessage, now: Date) -> Bool {
        guard message.state == .sent else { return false }
        guard let last = message.watchAskedAt else { return true }
        return now.timeIntervalSince(last) >= askInterval
    }

    /// True when the message sat at one check long enough. `status` is nil when the chat is not known to this app.
    public static func isLost(_ message: PendingMessage, chat status: SessionStatus?, now: Date) -> Bool {
        guard message.state == .sent, let tookIt = message.computerTookItAt else { return false }
        let waited = now.timeIntervalSince(tookIt)
        if waited >= ceiling { return true }
        guard waited >= grace, !message.computerWatches, let status else { return false }
        switch status {
        case .idle, .waiting, .ended: return true
        case .working, .unknown: return false
        }
    }
}

extension Outbox {
    /// Turns every message of `ref` that `SentWatchdog` calls lost into "Not sent". Run after `reconcile`, so a message
    /// whose row arrived is already gone. The result: the ids of the messages that failed (their failure context is built
    /// by the caller, `AppModel`, so it carries the retry that escapes the outbox, #552).
    @discardableResult
    mutating func failLostSent(for ref: SessionRef, chat status: SessionStatus?, now: Date = Date()) -> [UUID] {
        let lost = messages.filter { $0.ref == ref && !$0.awaitsLook && SentWatchdog.isLost($0, chat: status, now: now) }
        for message in lost { set(message.id, .failed(SentWatchdog.reason)) }
        return lost.map(\.id)
    }

    /// Its chat was read since the restart: the rules of `SentWatchdog` apply to it from here on.
    mutating func noteLooked(_ id: UUID) {
        guard let index = messages.firstIndex(where: { $0.id == id }) else { return }
        messages[index].awaitsLook = false
    }

    var chatsAwaitingLook: Set<SessionRef> { Set(messages.filter { $0.awaitsLook && $0.state == .sent }.map(\.ref)) }

    mutating func noteWatchAsked(_ id: UUID, at date: Date) {
        guard let index = messages.firstIndex(where: { $0.id == id }) else { return }
        messages[index].watchAskedAt = date
    }

    /// The computer's answer about a message at one check: `delivered` is one grey check of a message in the session,
    /// `queued` and `lost` mean the computer watches it. `lost` is settled by the caller (it needs a failure record).
    mutating func noteComputerAnswer(_ id: UUID, _ status: QueuedMessageStatus) {
        guard let index = messages.firstIndex(where: { $0.id == id }), messages[index].state == .sent else { return }
        messages[index].computerWatches = status.state != .unknown
        if status.state == .delivered { set(id, .delivered) }
    }

    public var hasSent: Bool { messages.contains { $0.state == .sent } }

    var chatsWithSent: Set<SessionRef> { Set(messages.filter { $0.state == .sent }.map(\.ref)) }
}
