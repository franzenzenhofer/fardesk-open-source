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
            ? "\(health.unreadableSessions) \(health.unreadableSessions == 1 ? "chat" : "chats") could not be read."
            : nil
        guard hooksLine != nil || unreadableLine != nil else { return nil }
    }

    /// Only missing hooks can be repaired from the phone.
    public var offersRepair: Bool { hooksLine != nil }
}
