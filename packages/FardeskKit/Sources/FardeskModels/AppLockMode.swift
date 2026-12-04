import Foundation

/// How the app lock behaves (PLAN-APP-LOCK.md section 3). Lives in FardeskModels because the app, the widgets and the
/// notification extension all read it through the lock snapshot.
public enum AppLockMode: String, Codable, CaseIterable, Sendable {
    case off
    case immediately
    case afterOneMinute
    case afterFiveMinutes
    case afterFifteenMinutes
    case afterOneHour
    case onlyForActions

    /// How long the app may stay away before it locks; nil for Off and Only for actions (no screen lock) and
    /// zero for Immediately.
    public var timeout: Duration? {
        switch self {
        case .off, .onlyForActions: nil
        case .immediately: .zero
        case .afterOneMinute: .seconds(60)
        case .afterFiveMinutes: .seconds(5 * 60)
        case .afterFifteenMinutes: .seconds(15 * 60)
        case .afterOneHour: .seconds(60 * 60)
        }
    }

    /// The timeout in seconds, for the wall-clock snapshot the widgets and the notification extension read.
    public var timeoutSeconds: TimeInterval? {
        timeout.map { Double($0.components.seconds) }
    }

    /// True when the whole app is covered and locked after being away (every timed mode).
    public var locksScreen: Bool { timeout != nil }

    /// True when single actions ask for the unlock and the app itself opens freely.
    public var gatesActions: Bool { self == .onlyForActions }

    /// Any mode but Off: something asks for the device unlock.
    public var isOn: Bool { self != .off }

    public var title: String {
        switch self {
        case .off: "Off"
        case .immediately: "Immediately"
        case .afterOneMinute: "After 1 minute"
        case .afterFiveMinutes: "After 5 minutes"
        case .afterFifteenMinutes: "After 15 minutes"
        case .afterOneHour: "After 1 hour"
        case .onlyForActions: "Only for actions"
        }
    }

    /// The second line under the title in the picker; nil for the plain timed steps.
    public var detail: String? {
        switch self {
        case .off: "Anyone with your unlocked iPhone can open Fardesk."
        case .immediately: "Ask every time you come back to Fardesk."
        case .onlyForActions: "Fardesk opens freely. Ask before you allow, send, answer or end something."
        default: nil
        }
    }

    /// What the first-pairing offer and a fresh "turn on" choose.
    public static let recommended = AppLockMode.afterOneMinute
}
