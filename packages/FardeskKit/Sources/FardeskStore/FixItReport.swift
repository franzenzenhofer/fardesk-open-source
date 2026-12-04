import FardeskModels
import Foundation

/// What came of a "Fix it": the helper chat is watched through the session updates the store already receives, and
/// the stuck chat gets ONE line when the helper is done. No timers: every call is driven by an update.
public struct FixItWatch: Equatable, Sendable {
    public enum Verdict: Equatable, Sendable {
        case wait
        case report(String)
    }

    public static let noResult = "Fix it ended without a result."

    public let helper: SessionRef
    public private(set) var seen = false
    public private(set) var worked = false
    /// When the helper was first seen idle without ever working: a helper that answered at once and went idle between
    /// two updates reports on its next change instead of never.
    public private(set) var idleSeenAt: Date?

    public init(helper: SessionRef) {
        self.helper = helper
    }

    /// `session` is the helper as the machine lists it now (nil when it is not listed).
    public mutating func update(with session: SessionSummary?) -> Verdict {
        guard let session else { return seen ? .report(Self.noResult) : .wait }
        seen = true
        if session.status == .working || session.status == .waiting || session.background > 0 {
            worked = true
            return .wait
        }
        switch session.status {
        case .ended: return .report(Self.line(of: session))
        case .idle where worked: return .report(Self.line(of: session))
        case .idle where idleSeenAt.map({ session.updatedAt > $0 }) == true: return .report(Self.line(of: session))
        case .idle:
            idleSeenAt = idleSeenAt ?? session.updatedAt
            return .wait
        default: return .wait
        }
    }

    /// "Fix it: <the helper's last summary line>", or the no-result sentence when it said nothing.
    static func line(of session: SessionSummary) -> String {
        let last = session.summary
            .split(whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .last { !$0.isEmpty }
        return last.map { "Fix it: \($0)" } ?? noResult
    }
}

extension AppModel {
    /// Called after every session update: tells the stuck chats whose helper is done, then forgets the pair.
    func reportFinishedFixes(on machineID: UUID) {
        guard (try? state.machine(id: machineID))?.isOnline == true else { return }
        for (stuck, watch) in fixHelpers where watch.helper.machineID == machineID {
            var next = watch
            let helper = (try? state.machine(id: machineID))?.sessions.first { $0.id == watch.helper.sessionID }
            switch next.update(with: helper) {
            case .wait:
                fixHelpers[stuck] = next
            case .report(let text):
                fixHelpers[stuck] = nil
                showNotice(ActionFeedback(text: text, state: .info, opens: watch.helper), in: .session(stuck))
            }
        }
    }
}
