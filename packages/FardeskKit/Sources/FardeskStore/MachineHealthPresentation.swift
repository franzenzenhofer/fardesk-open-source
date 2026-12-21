import FardeskModels

/// The plain lines under a machine's name when its health has problems.
public struct MachineHealthPresentation: Equatable, Sendable {
    public let hooksLine: String?
    public let unreadableLine: String?

    /// Nil when there is nothing to show: no health, or none of its problems.
    public init?(_ health: MachineHealth?) {
        guard let health else { return nil }
        hooksLine = health.homesWithoutHooks.isEmpty ? nil
            : "Approvals from \(health.homesWithoutHooks.joined(separator: ", ")) do not reach this phone."
        unreadableLine = health.unreadableSessions > 0
            ? "\(Plural.count(health.unreadableSessions, "chat")) could not be read."
            : nil
        guard hooksLine != nil || unreadableLine != nil else { return nil }
    }

    /// Both missing hooks and unreadable sessions can be repaired through Fix it.
    public var offersRepair: Bool { hooksLine != nil || unreadableLine != nil }
}
