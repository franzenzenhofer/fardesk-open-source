import FardeskModels
import Foundation

/// What the session list shows: every chat, the chats of one coding agent, or of one home (account) of that agent.
public enum ListFilter: Hashable, Sendable {
    case agent(String)
    case home(agent: String, home: String)

    /// True when `session` belongs to what this filter names.
    public func keeps(_ session: SessionSummary) -> Bool {
        switch self {
        case .agent(let agent): session.agentID == agent
        case .home(let agent, let home): session.agentID == agent && session.home == home
        }
    }
}

/// How much of the list shows: everything, or only the chats that need the owner (the "N need you" button, round 9).
public enum ListScope: Equatable, Sendable {
    case all
    case needsYou

    public func keeps(_ session: SessionSummary) -> Bool {
        self == .all || session.needsYou
    }
}

/// One agent in the filter menu, with the homes listed below it (owner, 2026-11-25: "All, Claude Code and its homes,
/// Codex, Pi").
public struct ListFilterGroup: Hashable, Sendable, Identifiable {
    public let agentID: String
    public let name: String
    public let homes: [String]
    public var id: String { agentID }

    public init(agentID: String, name: String, homes: [String]) {
        self.agentID = agentID
        self.name = name
        self.homes = homes
    }

    /// Only then do the homes get their own choices: with one home, choosing the agent already says it.
    public var hasSeveralHomes: Bool { homes.count > 1 }

    /// The filter for the whole agent.
    public var filter: ListFilter { .agent(agentID) }
    public func filter(home: String) -> ListFilter { .home(agent: agentID, home: home) }
    /// Every filter this group offers, the agent first.
    public var filters: [ListFilter] { [filter] + homes.map(filter(home:)) }
}

public enum ListFilters {
    /// The groups of every machine, merged by agent, in the order the machines name them; homes once each, in order.
    /// An older daemon that sends no agents counts as Claude with the machine's homes.
    public static func groups(machines: [MachineState]) -> [ListFilterGroup] {
        var order: [String] = []
        var names: [String: String] = [:]
        var homes: [String: [String]] = [:]
        for agent in machines.flatMap(\.filterAgents) {
            if names[agent.id] == nil { order.append(agent.id); names[agent.id] = displayName(agent) }
            for home in agent.homes where !(homes[agent.id] ?? []).contains(home) { homes[agent.id, default: []].append(home) }
        }
        return order.map { ListFilterGroup(agentID: $0, name: names[$0] ?? $0, homes: homes[$0] ?? []) }
    }

    /// The menu is worth showing once there is more than one thing to choose between.
    public static func isWorthShowing(_ groups: [ListFilterGroup]) -> Bool {
        groups.count > 1 || groups.contains { $0.homes.count > 1 }
    }

    /// The sessions `filter` and `scope` keep; all of them when there is no filter and the scope is `.all`.
    public static func filtered(_ sessions: [SessionSummary], by filter: ListFilter?, scope: ListScope = .all) -> [SessionSummary] {
        let inScope = sessions.filter(scope.keeps)
        guard let filter else { return inScope }
        return inScope.filter(filter.keeps)
    }

    /// The filter as the menu names it: "All", the agent's name, or the bare home name.
    public static func name(of filter: ListFilter?, groups: [ListFilterGroup]) -> String {
        switch filter {
        case .agent(let id): groups.first { $0.agentID == id }?.name ?? id
        case .home(_, let home): home
        case nil: "All"
        }
    }

    /// The one line under a computer whose chats the filter hides all (#259): "No chats in Work", "No Codex chats".
    public static func noChatsLine(for filter: ListFilter, groups: [ListFilterGroup]) -> String {
        switch filter {
        case .agent: "No \(name(of: filter, groups: groups)) chats"
        case .home(_, let home): "No chats in \(home)"
        }
    }

    /// The product name the owner uses ("Claude Code"), else the name the daemon sends (e.g. "Pi").
    private static func displayName(_ agent: AgentInfo) -> String {
        AgentKind(rawValue: agent.id)?.productName ?? agent.displayName
    }
}

/// What one computer's section of the list shows under the chosen filter and scope.
public struct MachineSectionContent: Equatable, Sendable {
    public let rows: [SessionSummary]
    /// One short line when the chosen filter hides every chat of this computer ("No chats in Work", #259): without it
    /// the header stood alone and the list looked broken. Nil otherwise.
    public let filterLine: String?
    /// False under "Only chats that need you" for a computer with no such chat: its section is left out (#257).
    public let isShown: Bool
}

extension MachineState {
    /// The one rule for a computer's section: its rows (`rows(by:scope:)`), and under a filter that hides all of them the
    /// line that says so.
    public func section(by filter: ListFilter?, scope: ListScope, groups: [ListFilterGroup]) -> MachineSectionContent {
        let rows = rows(by: filter, scope: scope)
        switch scope {
        case .needsYou:
            return MachineSectionContent(rows: rows, filterLine: nil, isShown: !rows.isEmpty)
        case .all:
            let line = rows.isEmpty ? filter.map { ListFilters.noChatsLine(for: $0, groups: groups) } : nil
            return MachineSectionContent(rows: rows, filterLine: line, isShown: true)
        }
    }

    /// The agents this machine offers for the list filter.
    var filterAgents: [AgentInfo] {
        guard let machine else { return [] }
        if let agents = machine.agents { return agents }
        let kind = AgentKind(rawValue: AgentKind.defaultID) ?? .unknown
        return [AgentInfo(id: AgentKind.defaultID, displayName: kind.displayName, capabilities: [], homes: machine.homes)]
    }
}
