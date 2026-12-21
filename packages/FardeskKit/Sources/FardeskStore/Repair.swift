import FardeskModels
import Foundation

/// The one operation a Fix it repairs (#551). Every entry point names its target; the same target from two screens is the
/// same repair (#567), and the target says how a fresh check proves it works again (`RepairCheck`, #565).
public enum RepairTarget: Hashable, Sendable {
    /// A chat that does not go on (a card, the Actions menu, a quiet working chat).
    case chat(SessionRef)
    /// One message that did not arrive (#552, #563): only this message is checked, sent again or kept.
    case message(SessionRef, UUID)
    /// A chat the app cannot find any more (#554).
    case missingChat(SessionRef)
    /// A paired computer that stopped answering (#555).
    case machine(UUID)
    /// A health problem of one machine (#558).
    case health(UUID)
    /// A failure of a computer that belongs to no chat (an alert, a failed notice): keyed by the failure's id, on its machine.
    case failure(UUID, machine: UUID)
    /// A search index that could not open or failed to sync (#557).
    case search
    /// A machine whose update did not finish (#553): the update runs again for only that machine and is checked.
    case update(UUID)

    /// The machine the repair is about.
    public var machineID: UUID? {
        switch self {
        case .chat(let ref), .message(let ref, _), .missingChat(let ref): ref.machineID
        case .machine(let id), .health(let id), .failure(_, let id), .update(let id): id
        case .search: nil
        }
    }

    /// The chat the repair is about, when it is about one.
    public var chat: SessionRef? {
        switch self {
        case .chat(let ref), .message(let ref, _), .missingChat(let ref): ref
        case .search, .machine, .health, .failure, .update: nil
        }
    }
}

/// Where a repair stands, as the screen where Fix it was tapped shows it (#566).
public enum RepairPhase: Equatable, Sendable {
    case checking
    case repairing
    /// A helper or the Coordinator works on it; `helper` is its chat (open it only on request).
    case helping(helper: SessionRef)
    case verifying
    /// The helper waits for a choice only the owner may make: its request is shown here, on the device that asked (#564).
    case needsDecision(helper: SessionRef)
    /// Nothing that could repair it answers; the repair goes on when one does, until `until` (#568).
    case waitingForConnection(until: Date)
    /// A fresh check confirmed the original operation works again.
    case fixed(String)
    /// The fresh check still fails: the blocker in words (#565).
    case stillBlocked(String)
    case cancelled(String)

    /// The repair still runs (a second tap shows it, it does not start another one).
    public var isActive: Bool {
        switch self {
        case .checking, .repairing, .helping, .verifying, .needsDecision, .waitingForConnection: true
        case .fixed, .stillBlocked, .cancelled: false
        }
    }

    /// The helper's chat while one works or waits.
    public var helper: SessionRef? {
        switch self {
        case .helping(let helper), .needsDecision(let helper): helper
        default: nil
        }
    }
}

/// One repair: its target, who asked (#560) and where it stands. A new id per tap that starts one, so a late answer of a
/// cancelled or replaced repair is recognised and ignored (#567).
public struct RepairRun: Identifiable, Equatable, Sendable {
    public let id: UUID
    public let target: RepairTarget
    public let initiator: InitiatingDevice
    public let startedAt: Date
    public internal(set) var phase: RepairPhase
    /// What the repair did so far, oldest first, for the result line and an honest cancel.
    public internal(set) var steps: [String] = []
    /// The failure Fix it was tapped on, kept for the helper's words and for a repair that waits for a connection.
    public let failure: FailureContext?
    /// The chat that goes on after a take over or a resume changed the chat's id: every later check reads this one.
    public internal(set) var successor: SessionRef?
    /// How the helper's chat goes, driven by the session updates the store receives (no timers).
    var watch: FixItWatch?
    /// The helper chat this repair started, also after it ended: the result offers to open it.
    public internal(set) var lastHelper: SessionRef?

    init(target: RepairTarget, initiator: InitiatingDevice, failure: FailureContext? = nil, at date: Date = Date()) {
        id = UUID()
        self.target = target
        self.initiator = initiator
        self.failure = failure
        startedAt = date
        phase = .checking
    }

    /// The chat a check reads now: the successor once there is one.
    public var currentChat: SessionRef? { successor ?? target.chat }
}

/// Every repair of this app by target: at most one active repair per target (#567). Finished runs stay until the next
/// tap on that target or until the owner dismisses them, so the result stays where Fix it was tapped.
public struct Repairs: Equatable, Sendable {
    public private(set) var runs: [RepairTarget: RepairRun] = [:]

    public init() {}

    public func run(for target: RepairTarget) -> RepairRun? { runs[target] }

    /// A new run, or nil when one for this target is still active (the caller shows that one instead).
    mutating func begin(_ target: RepairTarget, initiator: InitiatingDevice, failure: FailureContext? = nil, at date: Date = Date()) -> RepairRun? {
        if runs[target]?.phase.isActive == true { return nil }
        let run = RepairRun(target: target, initiator: initiator, failure: failure, at: date)
        runs[target] = run
        return run
    }

    mutating func setSuccessor(_ ref: SessionRef, for id: UUID, _ target: RepairTarget) {
        guard runs[target]?.id == id else { return }
        runs[target]?.successor = ref
    }

    mutating func setWatch(_ watch: FixItWatch?, for id: UUID, _ target: RepairTarget) {
        guard runs[target]?.id == id else { return }
        runs[target]?.watch = watch
        if let helper = watch?.helper { runs[target]?.lastHelper = helper }
    }

    /// True while `id` is the current run of its target and still active: every step of a repair asks before it acts.
    func isCurrent(_ id: UUID, _ target: RepairTarget) -> Bool {
        runs[target].map { $0.id == id && $0.phase.isActive } ?? false
    }

    /// Moves the run `id` on; a run that is no longer current is left alone (a late answer after a cancel).
    @discardableResult
    mutating func set(_ phase: RepairPhase, for id: UUID, _ target: RepairTarget) -> Bool {
        guard isCurrent(id, target) else { return false }
        runs[target]?.phase = phase
        return true
    }

    mutating func note(_ step: String, for id: UUID, _ target: RepairTarget) {
        guard runs[target]?.id == id else { return }
        runs[target]?.steps.append(step)
    }

    /// Cancel: the run stops acting; what it already did is said.
    mutating func cancel(_ target: RepairTarget) {
        guard let run = runs[target], run.phase.isActive else { return }
        let done = run.steps.isEmpty ? "Nothing was changed." : "Done before the cancel: \(run.steps.joined(separator: "; "))."
        runs[target]?.phase = .cancelled("Cancelled. \(done)")
    }

    mutating func dismiss(_ target: RepairTarget) {
        guard runs[target]?.phase.isActive == false else { return }
        runs[target] = nil
    }

    /// The active runs that wait for a machine to answer again.
    var waitingForConnection: [RepairRun] {
        runs.values.filter { if case .waitingForConnection = $0.phase { true } else { false } }
    }

    /// The active runs whose helper is `helper`.
    func runs(helpedBy helper: SessionRef) -> [RepairRun] {
        runs.values.filter { $0.phase.helper == helper }
    }

    /// Forgets every run of a machine that left the app (unpaired, revoked) and everything on logout.
    mutating func forget(machine machineID: UUID) {
        runs = runs.filter { $0.key.machineID != machineID && $0.value.phase.helper?.machineID != machineID }
    }

    mutating func forgetAll() { runs = [:] }
}
