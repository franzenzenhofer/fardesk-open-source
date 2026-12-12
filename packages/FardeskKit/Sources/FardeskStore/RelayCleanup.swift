import FardeskClient
import Foundation

/// What one step of ending a relay registration did.
public enum RelayStep: Equatable, Sendable {
    case done
    case failed(String)
}

/// What retiring one registration did, step by step (R09). A step that was done in an earlier attempt counts as done.
public struct RelayRetireOutcome: Equatable, Sendable {
    /// The computer forgot the registration (or it is no longer paired with this phone).
    public var machine: RelayStep
    /// The relay unregistered it, or said it was gone already.
    public var relay: RelayStep
    /// The key left this phone (all steps done), or the progress was kept for a retry.
    public var keychain: RelayStep

    public init(machine: RelayStep = .done, relay: RelayStep = .done, keychain: RelayStep = .done) {
        self.machine = machine
        self.relay = relay
        self.keychain = keychain
    }

    /// Everything is gone: nothing is left to retry.
    public var isComplete: Bool { machine == .done && relay == .done && keychain == .done }

    /// One line per step that failed, for the computer named `name`, in the words of the settings screen.
    public func failureLines(for name: String) -> [String] {
        [
            (machine, "\(name) was not told yet"),
            (relay, "\(name): the relay did not remove it yet"),
            (keychain, "\(name): the key on this phone was not removed yet"),
        ].compactMap { step, text in
            guard case .failed(let reason) = step else { return nil }
            return "\(text) (\(reason))"
        }
    }
}

public enum RelayCleanup {
    /// The relay's answers to an unregister that mean the registration is gone there already: 403 (it has no such registration,
    /// the same answer as a wrong secret) and 410 (gone). A 503 or 429, a network error or a timeout mean: try again later.
    static let goneStatuses: Set<Int> = [403, 410]

    /// Whether an unregister that failed still leaves the registration ended at the relay.
    public static func endedAtRelay(_ error: any Error) -> Bool {
        guard case .refused(let status) = error as? RelayAPIError else { return false }
        return goneStatuses.contains(status)
    }
}
