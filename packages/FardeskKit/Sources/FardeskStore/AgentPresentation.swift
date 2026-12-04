import FardeskModels
import Foundation

/// How the app names and shows one coding agent: from `Machine.agents` when the machine lists it (feature
/// `agentCapabilities`), else from the two agents an older daemon could send. No other code in the app needs to know
/// an agent by name.
public struct AgentPresentation: Equatable, Sendable {
    public let id: String
    public let displayName: String
    /// The command that continues a session in a terminal, `{id}` standing for the session id; nil when the agent has none.
    public let resumeCommand: String?
    /// An SF Symbol for an agent the app has no avatar picture for.
    public let symbol: String?
    /// The machine's main agent (the first it lists): it is not named in a chat header.
    public let isDefault: Bool
    /// The machine or this app knows the agent by name.
    public let isKnown: Bool

    public init(agentID: String, agents: [AgentInfo]?) {
        id = agentID
        if let info = agents?.first(where: { $0.id == agentID }) {
            displayName = info.displayName
            resumeCommand = info.resumeCommand
            symbol = info.symbol
            isDefault = agents?.first?.id == agentID
            isKnown = true
        } else {
            let legacy = LegacyCapabilities.agent(id: agentID)
            displayName = legacy?.name ?? AgentKind.unknown.displayName
            resumeCommand = legacy?.resume
            symbol = nil
            isDefault = agentID == LegacyCapabilities.defaultAgentID
            isKnown = legacy != nil
        }
    }

    public init(session: SessionSummary, agents: [AgentInfo]?) {
        self.init(agentID: session.agentID, agents: agents)
    }

    /// The command that continues this session in a terminal; nil when the agent names none.
    public func terminalCommand(sessionID: String) -> String? {
        resumeCommand?.replacingOccurrences(of: "{id}", with: sessionID)
    }
}
