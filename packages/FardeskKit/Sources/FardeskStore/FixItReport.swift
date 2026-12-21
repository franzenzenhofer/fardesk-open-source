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
    /// Called after every session update of a machine: moves on every repair whose helper runs there. A helper that waits
    /// brings its choice to the device that asked (#564); a helper that is done hands over to the app's own check (#565).
    func reportFinishedFixes(on machineID: UUID) {
        guard machineAnswers(machineID) else { return }
        for run in repairs.runs.values {
            guard var watch = run.watch, watch.helper.machineID == machineID else { continue }
            let helper = (try? state.machine(id: machineID))?.sessions.first { $0.id == watch.helper.sessionID }
            followDecision(run, helper: watch.helper, status: helper?.status)
            switch watch.update(with: helper) {
            case .wait:
                repairs.setWatch(watch, for: run.id, run.target)
            case .report(let line):
                repairs.setWatch(nil, for: run.id, run.target)
                Task { await verifyAfterHelper(run, said: line) }
            }
        }
    }

    /// The helper waits for a permission, a question or a plan: the repair shows it where Fix it was tapped and loads the
    /// helper's feed, so its request card answers there through the normal answer path; it works again: back to helping.
    private func followDecision(_ run: RepairRun, helper: SessionRef, status: SessionStatus?) {
        switch (run.phase, status) {
        case (.helping, .waiting?):
            repairs.set(.needsDecision(helper: helper), for: run.id, run.target)
            Task { await openSession(helper) }
        case (.needsDecision, .working?):
            repairs.set(.helping(helper: helper), for: run.id, run.target)
        default:
            break
        }
    }
}
