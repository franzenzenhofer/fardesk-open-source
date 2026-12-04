import Foundation

/// When the connectivity banner may show (#235). `ConnectivityBanner.decide` says what is wrong; this clock says when
/// that reaches the screen, with the rule of the app's one spinner (`SpinnerClock`): the banner shows only after
/// nothing has answered for `quiet`, and once shown it stays at least `minimumShown`, so it neither flashes up for a
/// moment nor goes before it can be read. Times are seconds on a steady clock; the app uses the system uptime.
///
/// Launch, foreground and every reconnect start (`restart`) set aside what the machines said before: until a machine is
/// heard from again (it answers, or a fresh attempt fails) it counts as connecting, so a state from before the app went
/// away never shows the banner. The wait for `quiet` starts again there as well.
public struct ConnectivityBannerClock: Equatable, Sendable {
    /// 3 s: nothing answers this long before the banner shows. A machine on a good link answers well within it
    /// (seen 2026-11-30: the hub answered 0.4 s after the app came back).
    public static let quiet: TimeInterval = 3
    /// 3 s: long enough to read the banner's sentence. A tap on the banner ends it earlier.
    public static let minimumShown: TimeInterval = 3
    public static let standard = SpinnerTiming(delay: quiet, minimum: minimumShown)
    /// The banner follows the connections at once: for tests that look at the decision alone.
    public static let immediate = SpinnerTiming(delay: 0, minimum: 0)

    private var outage: SpinnerClock
    private var unheard: Set<UUID> = []
    /// What the banner says while it shows: the latest reason, kept through its minimum time.
    private var reason: ConnectivityBanner?
    private var dismissed = false

    public init(timing: SpinnerTiming = standard) {
        outage = SpinnerClock(timing: timing)
    }

    /// The connections the decision reads: a machine not heard from since the last restart counts as connecting.
    public func connections(of machines: [MachineState]) -> [ConnectionState] {
        machines.map { unheard.contains($0.id) ? .connecting : $0.connection }
    }

    /// The app (re)connects to these machines at `now`: launch, foreground or a reconnect start.
    public mutating func restart(machines: [UUID], at now: TimeInterval) {
        unheard = Set(machines)
        note(nil, at: now)
    }

    /// The machine answered, or a fresh attempt failed: its connection counts again. True when it had not counted.
    public mutating func heard(from machineID: UUID) -> Bool {
        unheard.remove(machineID) != nil
    }

    /// What the connections say at `now`: a reason when nothing answers, nil when something does.
    public mutating func note(_ banner: ConnectivityBanner?, at now: TimeInterval) {
        guard let banner else { return outage.end(at: now) }
        if !outage.isRunning, dismissed {
            // A new outage after a tap: it waits the quiet time again instead of taking up the tapped banner.
            outage = SpinnerClock(timing: outage.timing)
            dismissed = false
        }
        reason = banner
        outage.begin(at: now)
    }

    /// The user tapped the banner: one that only waits for its minimum time goes now. A banner whose reason still holds
    /// stays, because it is true.
    public mutating func dismiss(at now: TimeInterval) {
        if outage.decision(at: now).phase == .held { dismissed = true }
    }

    /// The banner on screen at `now`, nil when none.
    public func banner(at now: TimeInterval) -> ConnectivityBanner? {
        isShown(outage.decision(at: now)) ? reason : nil
    }

    /// When `banner(at:)` may change without a new note; nil when only a note or a restart can change it.
    public func nextChange(at now: TimeInterval) -> TimeInterval? {
        let decision = outage.decision(at: now)
        return decision.phase == .held && dismissed ? nil : decision.nextChange
    }

    private func isShown(_ decision: SpinnerDecision) -> Bool {
        decision.isVisible && !(decision.phase == .held && dismissed)
    }
}
