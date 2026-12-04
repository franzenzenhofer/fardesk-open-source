import Foundation

/// One coding agent a machine can show (`Machine.agents`, feature `agentCapabilities`): everything the app needs to
/// present the agent without code of its own. Names are added by newer daemons; an unknown one is ignored.
public struct AgentInfo: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let displayName: String
    /// The most this agent can do on that machine, by name (`SessionCapability`).
    public let capabilities: [String]
    public let version: String?
    /// The names of the agent's homes (accounts) on that machine.
    public let homes: [String]
    /// The command that continues a session in a terminal; `{id}` stands for the session id.
    public let resumeCommand: String?
    /// An SF Symbol name for an agent the app has no picture for.
    public let symbol: String?
    /// Why the agent's program cannot run on that machine now, in plain words ("pi was not found on this computer");
    /// nil while nothing is missing, and from a daemon before 4.38.0. Such an agent lacks the capabilities that start it.
    public let unavailable: String?

    public init(
        id: String, displayName: String, capabilities: [String], version: String? = nil, homes: [String] = [],
        resumeCommand: String? = nil, symbol: String? = nil, unavailable: String? = nil
    ) {
        self.id = id
        self.displayName = displayName
        self.capabilities = capabilities
        self.version = version
        self.homes = homes
        self.resumeCommand = resumeCommand
        self.symbol = symbol
        self.unavailable = unavailable
    }

    private enum CodingKeys: String, CodingKey {
        case id, displayName, capabilities, version, homes, resumeCommand, symbol, unavailable
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        displayName = try c.decode(String.self, forKey: .displayName)
        capabilities = try c.decode([String].self, forKey: .capabilities)
        version = try c.decode(String?.self, forKey: .version)
        homes = try c.decode([String].self, forKey: .homes)
        resumeCommand = try c.decodeIfPresent(String.self, forKey: .resumeCommand)
        symbol = try c.decodeIfPresent(String.self, forKey: .symbol)
        // Tolerant: an empty or unreadable reason counts as none.
        unavailable = (try? c.decodeIfPresent(String.self, forKey: .unavailable)).flatMap { $0.isEmpty ? nil : $0 }
    }

    /// `version` is sent as null when unknown, so it is written as null, not left out.
    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(displayName, forKey: .displayName)
        try c.encode(capabilities, forKey: .capabilities)
        try c.encode(version, forKey: .version)
        try c.encode(homes, forKey: .homes)
        try c.encodeIfPresent(resumeCommand, forKey: .resumeCommand)
        try c.encodeIfPresent(symbol, forKey: .symbol)
        try c.encodeIfPresent(unavailable, forKey: .unavailable)
    }
}
