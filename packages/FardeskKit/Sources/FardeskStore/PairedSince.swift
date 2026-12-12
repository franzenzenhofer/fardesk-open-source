import Foundation

/// Settings > This device, "Paired since": when each machine first knew this device (its own row in the machine's list
/// of signed-in devices). One row per machine, by its id: two machines may carry the same name. Sorted by name.
public struct PairedSince: Sendable, Equatable {
    public struct Row: Sendable, Equatable, Identifiable {
        public let id: UUID
        public let machine: String
        public let since: Date
    }

    public private(set) var rows: [Row] = []

    public init() {}

    /// Takes the answer of one machine; a machine whose list has no row for this device changes nothing.
    public mutating func apply(_ machine: MachineDevices) {
        guard let own = machine.devices.first(where: \.current) else { return }
        rows.removeAll { $0.id == machine.machineID }
        rows.append(Row(id: machine.machineID, machine: machine.machineName, since: own.createdAt))
        rows.sort { $0.machine < $1.machine }
    }
}
