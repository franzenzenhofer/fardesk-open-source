import FardeskModels
import Foundation

/// What the screen where Fix it was tapped shows of its repair (#566): one line, whether it still runs, and the controls.
/// The view draws exactly this; the words live here, once.
public struct RepairPresentation: Equatable, Sendable {
    public enum Control: String, Equatable, Sendable, CaseIterable {
        case cancel
        case dismiss
        case again
        case openHelper

        public var title: String {
            switch self {
            case .cancel: "Cancel"
            case .dismiss: "Close"
            case .again: "Fix it again"
            case .openHelper: "Open the helper chat"
            }
        }

        public var identifier: String { "repair-\(rawValue)" }
    }

    public enum Tone: Equatable, Sendable {
        case working
        case decision
        case fixed
        case blocked
    }

    public let line: String
    public let tone: Tone
    public let isBusy: Bool
    public let controls: [Control]
    /// The helper whose request the owner answers here (`needsDecision`).
    public let decisionIn: SessionRef?

    public init(_ run: RepairRun, now: Date = Date()) {
        let helper = run.phase.helper
        decisionIn = if case .needsDecision(let ref) = run.phase { ref } else { nil }
        isBusy = run.phase.isActive && decisionIn == nil
        (line, tone) = Self.words(run.phase, now: now)
        controls = Self.available(run.phase, helper: helper ?? run.lastHelper)
    }

    static func words(_ phase: RepairPhase, now: Date) -> (String, Tone) {
        switch phase {
        case .checking: ("Checking...", .working)
        case .repairing: ("Repairing...", .working)
        case .helping: ("A helper is repairing it...", .working)
        case .verifying: ("Verifying...", .working)
        case .needsDecision: ("Needs your decision: the helper asks below.", .decision)
        case .waitingForConnection(let until):
            ("Waiting for a connection. Fix it goes on when a computer answers, for \(minutes(until.timeIntervalSince(now))) more min.", .working)
        case .fixed(let words): ("Fixed. \(words)", .fixed)
        case .stillBlocked(let words): ("Still blocked. \(words)", .blocked)
        case .cancelled(let words): (words, .blocked)
        }
    }

    static func available(_ phase: RepairPhase, helper: SessionRef?) -> [Control] {
        let open: [Control] = helper == nil ? [] : [.openHelper]
        switch phase {
        case .checking, .repairing, .verifying, .waitingForConnection: return [.cancel]
        case .helping, .needsDecision: return open + [.cancel]
        case .fixed: return [.dismiss]
        case .stillBlocked, .cancelled: return [.again] + open + [.dismiss]
        }
    }

    static func minutes(_ seconds: TimeInterval) -> Int { max(1, Int((seconds / 60).rounded(.up))) }
}
