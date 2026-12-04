/// `Machine.health` and the answer of `POST /v1/machine/hooks/repair`: what the daemon found wrong on its machine.
public struct MachineHealth: Codable, Sendable, Hashable {
    /// Names of the Claude homes whose approvals do not reach the phone because the hooks are not installed.
    public let homesWithoutHooks: [String]
    /// Sessions whose transcript the daemon could not read.
    public let unreadableSessions: Int

    public init(homesWithoutHooks: [String], unreadableSessions: Int) {
        self.homesWithoutHooks = homesWithoutHooks
        self.unreadableSessions = unreadableSessions
    }
}
