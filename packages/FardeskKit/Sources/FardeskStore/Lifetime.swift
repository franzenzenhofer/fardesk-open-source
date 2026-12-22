import Foundation

/// How often a login or a machine has been forgotten. It only goes up, so work that was started before compares unequal,
/// also when the same machine id is paired again (#480, #481, #483).
struct Lifetime: Equatable, Sendable {
    private var ended = 0

    mutating func end() { ended += 1 }
}

/// Who a call was made for: this login and this machine.
struct MachineLifetime: Equatable, Sendable {
    let login: Lifetime
    let machine: Lifetime
}

extension AppModel {
    /// Read before a call that waits; work whose value is no longer this one writes and sends nothing.
    func lifetime(of machineID: UUID) -> MachineLifetime {
        MachineLifetime(login: loginLifetime, machine: machineLifetimes[machineID, default: Lifetime()])
    }
}
