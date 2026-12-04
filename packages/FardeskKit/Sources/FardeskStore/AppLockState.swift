import FardeskModels
import Foundation

/// A clock that only moves forward and keeps counting while the phone sleeps. Injected so tests can set the time;
/// changing the system date cannot move it.
public protocol MonotonicClock: Sendable {
    func now() -> Duration
}

/// The production clock: `ContinuousClock` counts while the device sleeps, which is what "away for 5 minutes" means.
public struct SystemMonotonicClock: MonotonicClock {
    private let start = ContinuousClock.now

    public init() {}

    public func now() -> Duration { ContinuousClock.now - start }
}

/// What the scene is doing, as the lock sees it. `inactive` (app switcher, Control Center, the Face ID sheet) is not leaving.
public enum LockPhase: Equatable, Sendable {
    case active, inactive, background
}

/// The lock timer (PLAN-APP-LOCK.md decision 4): pure value type, every instant is passed in.
public struct AppLockState: Equatable, Sendable {
    public private(set) var mode: AppLockMode
    public private(set) var isLocked: Bool
    /// When the app left the foreground; nil while it is open. Only a leave starts it, an unlock never does.
    public private(set) var leftAt: Duration?
    private var domainStateHash: String?

    /// A cold start: locked whenever a timed mode is on.
    public init(mode: AppLockMode) {
        self.mode = mode
        isLocked = mode.locksScreen
    }

    /// True when a full-screen cover must replace the content: a timed mode and the scene is not in front.
    public func showsCover(phase: LockPhase) -> Bool {
        mode.locksScreen && phase != .active
    }

    public mutating func phaseChanged(to phase: LockPhase, at now: Duration) {
        switch phase {
        case .inactive:
            return
        case .background:
            if leftAt == nil { leftAt = now }
        case .active:
            guard let left = leftAt else { return }
            leftAt = nil
            guard let timeout = mode.timeout else { return }
            let away = now - left
            if away < .zero || away >= timeout { isLocked = true }
        }
    }

    /// Switching the mode applies from the next leave on; Off and Only for actions open the app at once.
    public mutating func setMode(_ newMode: AppLockMode) {
        mode = newMode
        if !newMode.locksScreen {
            isLocked = false
            leftAt = nil
        }
    }

    public mutating func lockNow() {
        if mode.locksScreen { isLocked = true }
    }

    public mutating func unlock(domainStateHash hash: String?) {
        isLocked = false
        if let hash { domainStateHash = hash }
    }

    /// A changed set of faces or fingers locks the app once, whatever the timer says. A signal, not a wall: the policy
    /// decides which credential the system then asks for.
    public mutating func noteDomainState(_ hash: String?) {
        guard let hash, let known = domainStateHash, known != hash else { return }
        lockNow()
    }
}
