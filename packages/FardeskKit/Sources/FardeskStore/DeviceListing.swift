import Foundation

/// The words of the device list (#536): the one line a machine's section shows while a revoke of it waits, so what is
/// spoken there names the machine.
public enum RevokeWords {
    public static func busy(on machine: String) -> String { "Revoking on \(machine)..." }
}

/// The device list of Settings, fed by readings that can overlap (every revocation starts a new full reading).
/// Only the newest reading may write into it, so an older answer arriving late can never bring back a device that
/// was revoked in between (R16, #428). Rows still appear machine by machine as they answer.
public struct DeviceListing: Equatable, Sendable {
    /// One row per machine, in name order; a machine that could not be read shows its problem.
    public private(set) var machines: [MachineDevices] = []
    /// True while the newest reading has not ended.
    public private(set) var isLoading = false
    private var generation = 0
    private var members: Set<UUID>?

    public init() {}

    /// A new reading starts: it becomes the only one allowed to write. Returns its generation.
    public mutating func begin() -> Int {
        generation += 1
        isLoading = true
        return generation
    }

    /// One machine's answer of the reading `generation`. Ignored when a newer reading has started since, and when the
    /// machine is not listed any more.
    public mutating func apply(_ machine: MachineDevices, generation reading: Int) {
        guard reading == generation, members?.contains(machine.machineID) != false else { return }
        machines.removeAll { $0.machineID == machine.machineID }
        machines.append(machine)
        machines.sort { $0.machineName < $1.machineName }
    }

    /// The reading `generation` ended. Loading ends only when it was the newest one; true then.
    @discardableResult
    public mutating func finish(generation reading: Int) -> Bool {
        guard reading == generation else { return false }
        isLoading = false
        return true
    }

    /// The machines that exist now: rows of others leave, and late answers for them are ignored from here on.
    public mutating func prune(to machineIDs: Set<UUID>) {
        members = machineIDs
        machines.removeAll { !machineIDs.contains($0.machineID) }
    }
}
