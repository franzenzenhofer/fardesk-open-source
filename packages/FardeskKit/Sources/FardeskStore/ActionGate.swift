import FardeskModels
import Foundation

/// Every action that changes something on a computer (PLAN-APP-LOCK.md decision 6). Reading is never an action.
public enum LockedAction: Equatable, Sendable, CaseIterable {
    case allow, allowRisky, plan, answer, send, pause, newSession
    case pairDevice
    case endSession, removeDevice, removeMachine, wipe
    case deny

    /// These always ask again in every mode but Off, also inside the grace window.
    var alwaysAsks: Bool {
        switch self {
        case .allowRisky, .endSession, .removeDevice, .removeMachine, .wipe, .pairDevice: true
        default: false
        }
    }

    /// These ask for the device owner (Face ID or passcode) in every mode, also with the app lock off (SEC-04): pairing
    /// another device hands out a second, long-lived token for this tailnet, so an unlocked phone alone must not be enough.
    var asksWithLockOff: Bool { self == .pairDevice }

    /// The reason Face ID shows for this action.
    public var reason: String {
        switch self {
        case .allow, .allowRisky: "Allow this action"
        case .plan: "Approve this plan"
        case .answer: "Answer this question"
        case .send: "Send this message"
        case .pause: "Pause this chat"
        case .newSession: "Start a new chat"
        case .pairDevice: "Pair another device"
        case .endSession: "End this chat"
        case .removeDevice: "Remove this device"
        case .removeMachine: "Remove this machine"
        case .wipe: "Erase Fardesk on this device"
        case .deny: "Deny this action"
        }
    }
}

/// Decides whether an action asks for the unlock, and remembers the last unlock for the 30 second reuse.
public struct ActionGate: Equatable, Sendable {
    public static let graceSeconds = 30

    public private(set) var lastUnlock: Duration?

    public init() {}

    public func needsUnlock(_ action: LockedAction, mode: AppLockMode, at now: Duration) -> Bool {
        if action.asksWithLockOff { return true }
        guard mode.isOn, action != .deny else { return false }
        if action.alwaysAsks { return true }
        guard mode.gatesActions else { return false }
        guard let last = lastUnlock else { return true }
        let since = now - last
        return since < .zero || since >= .seconds(Self.graceSeconds)
    }

    public mutating func recordUnlock(at now: Duration) {
        lastUnlock = now
    }
}
