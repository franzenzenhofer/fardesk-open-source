import FardeskModels
import FardeskStore
import Foundation
import Observation
import OSLog

/// Owns the app lock (PLAN-APP-LOCK.md): the state machine, the 30 second action reuse, the held notification action and
/// the snapshot the widgets and the notification extension read. All rules live in FardeskStore; this class feeds them
/// the clock, the scene phase and the answers of `DeviceAuthenticating`.
@MainActor
@Observable
final class AppLockController {
    private(set) var state: AppLockState
    private(set) var phase: LockPhase = .active
    private(set) var availability: AuthAvailability
    private(set) var isAuthenticating = false
    private(set) var needsTurnOffOffer = false
    private(set) var isOffering = false

    @ObservationIgnored private var gate = ActionGate()
    @ObservationIgnored private var held = HeldAction()
    @ObservationIgnored private var heldPerform: (@MainActor (PushAction) async -> Void)?
    @ObservationIgnored private var leftAtWallClock: Date?
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let authenticator: any DeviceAuthenticating
    @ObservationIgnored private let clock: any MonotonicClock
    /// Where the snapshot goes: the App Group file (widgets) and the shared keychain (the notification extension).
    @ObservationIgnored private let snapshots: [LockSnapshotStore]
    /// Told after every change of the snapshot file: the widget timelines, the Live Activity and the notification
    /// categories follow the lock from here.
    @ObservationIgnored var onSnapshot: ((LockSnapshot) -> Void)?
    /// Told after every change of what the lock hides (locked, unlocked, scene away or back): the window above the app
    /// and the voice follow from here, in the same turn as the change.
    @ObservationIgnored var onScreenChange: (() -> Void)?
    /// The Mac's observers of leaving and coming back (`startSystemObservers`); they go with this controller.
    @ObservationIgnored let systemObservers = SystemObservers()

    static let offerShownKey = "appLockOfferShown"

    init(
        defaults: UserDefaults = .standard,
        authenticator: any DeviceAuthenticating = SystemAuthenticator(),
        clock: any MonotonicClock = SystemMonotonicClock(),
        snapshots: [LockSnapshotStore] = [LockSnapshotStore.appGroup, LockSnapshotStore.sharedKeychain()].compactMap { $0 }
    ) {
        self.defaults = defaults
        self.authenticator = authenticator
        self.clock = clock
        self.snapshots = snapshots
        availability = authenticator.availability()
        let mode = AppLockMigration.migrate(defaults)
        state = AppLockState(mode: mode)
        // A locked start keeps the earlier leave time: the snapshot must never say "open" for a locked app.
        if state.isLocked { leftAtWallClock = snapshots.lazy.compactMap { $0.read()?.leftAt }.first }
        publish()
        startSystemObservers()
    }

    var mode: AppLockMode { state.mode }
    var isLocked: Bool { state.isLocked }
    var showsCover: Bool { state.showsCover(phase: phase) }

    var biometry: BiometryKind {
        if case .available(let kind) = availability { kind } else { .none }
    }

    var hasPasscode: Bool { availability != .passcodeNotSet }

    // MARK: Mode

    /// Switches the mode. Turning a lock on needs a device passcode: nothing else can unlock it.
    @discardableResult
    func setMode(_ mode: AppLockMode) -> Bool {
        refreshAvailability()
        if mode.isOn, !hasPasscode { return false }
        state.setMode(mode)
        AppLockMigration.store(mode, in: defaults)
        publish()
        return true
    }

    func lockNow() {
        state.lockNow()
        publish()
    }

    /// Turns the lock off from the lock screen when the device has no passcode: nothing protects the phone then anyway.
    func turnOff() {
        setMode(.off)
        needsTurnOffOffer = false
    }

    private func refreshAvailability() {
        availability = authenticator.availability()
    }

    // MARK: Scene phase

    func phaseChanged(to newPhase: LockPhase) {
        guard newPhase != phase else { return }
        // The system prompt makes the scene inactive; only a real leave (background) still counts while it is up.
        if isAuthenticating, newPhase == .inactive { return }
        phase = newPhase
        if newPhase == .background, leftAtWallClock == nil { leftAtWallClock = Date() }
        state.phaseChanged(to: newPhase, at: clock.now())
        if newPhase == .active {
            // Only a real unlock clears the leave time; a locked app that merely returns stays locked outside too.
            if !state.isLocked { leftAtWallClock = nil }
            refreshAvailability()
            if state.mode.locksScreen { state.noteDomainState(authenticator.domainStateHash()) }
            Task { await releaseHeldIfPossible() }
        }
        publish()
    }

    // MARK: Unlock

    /// Asks the system for the unlock; the lock screen's button and its one automatic prompt call this.
    func unlock() async {
        guard state.isLocked, !isAuthenticating else { return }
        refreshAvailability()
        isAuthenticating = true
        let outcome = await authenticator.authenticate(reason: LockWording.unlockReason)
        isAuthenticating = false
        switch AuthDecision.decide(outcome) {
        case .unlock:
            if case .success(let hash) = outcome { state.unlock(domainStateHash: hash) }
            if phase == .active, !state.isLocked { leftAtWallClock = nil }
            gate.recordUnlock(at: clock.now())
            needsTurnOffOffer = false
            publish()
            await releaseHeldIfPossible()
        case .turnOffAllowed:
            needsTurnOffOffer = true
        case .stayLocked, .retry:
            break
        }
    }

    // MARK: Actions

    /// True when the action needs the owner's unlock now: the mode and the 30 second reuse say so, and the device has a
    /// passcode to ask for.
    func willAsk(_ action: LockedAction) -> Bool {
        guard gate.needsUnlock(action, mode: state.mode, at: clock.now()) else { return false }
        refreshAvailability()
        return hasPasscode
    }

    /// True when the action may go on. Asks for the unlock when `willAsk` says so.
    func confirm(_ action: LockedAction) async -> Bool {
        guard willAsk(action) else { return true }
        isAuthenticating = true
        let outcome = await authenticator.authenticate(reason: action.reason)
        isAuthenticating = false
        guard case .success = outcome else { return false }
        gate.recordUnlock(at: clock.now())
        return true
    }

    /// An Allow or Reply tapped in a notification. With the lock on, the app comes to the front (the category says
    /// `.foreground`), asks for the unlock, and then runs the held action once.
    func runNotificationAction(_ action: PushAction, perform: @escaping @MainActor (PushAction) async -> Void) async {
        guard state.mode.isOn, action.lockedAction != nil else { return await perform(action) }
        held.hold(action, at: clock.now())
        heldPerform = perform
        await releaseHeldIfPossible()
    }

    private func releaseHeldIfPossible() async {
        guard phase == .active, !state.isLocked, let perform = heldPerform,
              let action = held.take(at: clock.now()) else { return }
        heldPerform = nil
        if let gated = action.lockedAction, !(await confirm(gated)) { return }
        await perform(action)
    }

    // MARK: Snapshot

    /// Far in the past: a locked app with no recorded leave (Lock now, a first start) reads as locked from outside.
    private static let longAgo = Date(timeIntervalSince1970: 0)
    private static let log = Logger(subsystem: AppIdentity.bundleID, category: "applock")

    private func publish() {
        defer { onScreenChange?() }
        if state.isLocked, leftAtWallClock == nil { leftAtWallClock = Self.longAgo }
        let snapshot = LockSnapshot(mode: state.mode, leftAt: leftAtWallClock)
        guard !snapshots.isEmpty else {
            onSnapshot?(snapshot)
            return
        }
        let saved = LockSnapshotStore.save(snapshot, to: snapshots)
        for failure in saved.failures {
            Self.log.error("The lock snapshot could not be saved: \(ErrorText.detail(failure), privacy: .public)")
        }
        // A failed save is told too: the widgets and the Live Activity then follow the lock time they were given.
        if saved.changed || !saved.failures.isEmpty { onSnapshot?(snapshot) }
    }

    // MARK: First pairing

    /// Shows the offer once, when no lock is on yet and the owner was never asked: after a machine is ready.
    func offerIfDue() {
        refreshAvailability()
        guard state.mode == .off, hasPasscode, !defaults.bool(forKey: Self.offerShownKey) else { return }
        isOffering = true
    }

    func markOffered() {
        defaults.set(true, forKey: Self.offerShownKey)
        isOffering = false
    }
}
