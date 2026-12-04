import Foundation

/// A session on one machine.
public struct SessionRef: Hashable, Sendable {
    public let machineID: UUID
    public let sessionID: String

    public init(machineID: UUID, sessionID: String) {
        self.machineID = machineID
        self.sessionID = sessionID
    }
}
