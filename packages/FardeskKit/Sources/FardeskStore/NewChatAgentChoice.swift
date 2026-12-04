import FardeskModels
import Foundation

/// What one agent takes in a new chat: the options the sheet shows and the fields the request carries.
public struct NewChatAgentTakes: Equatable, Sendable {
    /// Only the default agent (Claude) can start empty and wait for the first message; the others are created with the
    /// first message sent in their chat (`AppModel.createChat`).
    public let startEmpty: Bool
    public let permissionMode: Bool
    public let terminal: Bool
    public let worktree: Bool

    static let everything = NewChatAgentTakes(startEmpty: true, permissionMode: true, terminal: true, worktree: true)
    /// Codex and pi: a chat starts with its first message, takes no permission mode and no terminal window.
    static let withFirstMessage = NewChatAgentTakes(startEmpty: false, permissionMode: false, terminal: false, worktree: true)
}

/// The "Which agent?" question of the New Session sheet, answered from what a machine lists (`Machine.agents`, feature
/// `agentCapabilities`): which agents can start a chat, whether to ask at all, and what the chosen one takes. An older
/// daemon lists no agents: nothing is asked and the request is the one it always got.
public struct NewChatAgentChoice: Equatable, Sendable {
    /// Every agent the machine lists, in its order (the first is its default agent).
    private let listed: [AgentInfo]
    /// The agents that can start a chat now, in the machine's order.
    public let startable: [AgentInfo]
    /// The agents whose program the machine cannot find now, with its reason (`AgentInfo.unavailable`, daemon 4.38.0):
    /// the picker shows them greyed with the reason under the name, so the owner sees why one is missing. None from an
    /// older daemon.
    public let missing: [Missing]

    /// An agent the picker shows but cannot start.
    public struct Missing: Equatable, Sendable, Identifiable {
        public let id: String
        public let name: String
        public let reason: String
    }

    /// `hubAllows` is false when the machine is reached through a hub that predates `agent-capabilities`: it would drop
    /// the `agent` field and start Claude, so the question is not asked.
    public init(agents: [AgentInfo]?, hubAllows: Bool = true) {
        let all = hubAllows ? agents ?? [] : []
        let canStart = all.filter { $0.capabilities.contains(SessionCapability.start.rawValue) }
        let startableIDs = Set(canStart.map(\.id))
        listed = all
        startable = canStart
        missing = all.compactMap { agent in
            guard !startableIDs.contains(agent.id), let reason = agent.unavailable else { return nil }
            return Missing(id: agent.id, name: AgentPresentation(agentID: agent.id, agents: all).displayName, reason: reason)
        }
    }

    /// A machine that lists no agents: nothing is asked.
    public static let unasked = NewChatAgentChoice(agents: nil)

    /// Two or more agents can start a chat: the sheet asks first.
    public var isAsked: Bool { startable.count > 1 }

    /// The sheet shows the Agent row: there is a choice, or an agent is missing whose reason the owner should see. The
    /// request is the same as without the row while only one agent can start (`requestedAgentID`).
    public var showsPicker: Bool { isAsked || (!startable.isEmpty && !missing.isEmpty) }

    /// The agents to show, named and pictured as everywhere else in the app.
    public var options: [AgentPresentation] { startable.map { AgentPresentation(agentID: $0.id, agents: listed) } }

    /// The agent the chat runs under: the pick while it can start, else the machine's default (the first that can).
    /// nil when the machine lists none (an older daemon).
    public func selected(_ pick: String?) -> AgentInfo? {
        startable.first { $0.id == pick } ?? startable.first
    }

    public func takes(_ pick: String?) -> NewChatAgentTakes {
        guard let agent = selected(pick), agent.id != AgentKind.defaultID else { return .everything }
        return .withFirstMessage
    }

    /// The agent id the request names: when the sheet asks, or when the only agent that can start is not the machine's
    /// default. Never for an older daemon or a single default agent, so those get the request they got before.
    public func requestedAgentID(_ pick: String?) -> String? {
        guard let agent = selected(pick) else { return nil }
        return isAsked || agent.id != listed.first?.id ? agent.id : nil
    }

    /// The homes to ask about: the machine's own while the default agent runs (`machineHomes`), the chosen agent's own
    /// accounts otherwise; none while there is just one (the daemon then uses it).
    public func homeChoices(_ pick: String?, machineHomes: [String]) -> [String] {
        guard let agent = selected(pick), agent.id != AgentKind.defaultID else { return machineHomes.count > 1 ? machineHomes : [] }
        return agent.homes.count > 1 ? agent.homes : []
    }

    /// Whether the model picker is shown: the machine's model list is Claude's, so another agent gets no picker.
    public func showsModels(_ pick: String?) -> Bool { takes(pick) == .everything }
}
