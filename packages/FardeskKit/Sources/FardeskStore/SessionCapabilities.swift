import FardeskModels
import Foundation

/// What an app that predates feature `agentCapabilities` knew, kept for a daemon (or a hub, which may strip the
/// field) that sends no capabilities: Claude by what `replyMode`, `canStop` and `status` allow, every other agent
/// listed, read, live and nameable only. The daemon computes the same sets for Claude (`claudeSessionCapabilities`).
public enum LegacyCapabilities {
    /// The agent an older daemon's sessions come from unless they say otherwise; the one the app does not name in a chat header.
    public static let defaultAgentID = AgentKind.defaultID

    /// The two agents a daemon before `agentCapabilities` could send: the name and the terminal command (`{id}` is the session id).
    public static func agent(id: String) -> (name: String, resume: String)? {
        switch AgentKind(rawValue: id) {
        case .claude: (AgentKind.claude.displayName, "claude --resume {id}")
        case .codex: (AgentKind.codex.displayName, "codex resume {id}")
        case .unknown, nil: nil
        }
    }

    public static func of(_ session: SessionSummary) -> Set<SessionCapability> {
        guard session.agent == .claude else { return [.list, .read, .live, .name] }
        let ended = session.status == .ended
        var all: Set<SessionCapability> = [
            .list, .read, .detail, .live, .approve, .answer, .questionChat, .dialog, .fork, .openTerminal, .name,
        ]
        switch session.replyMode {
        case .composer, .unknown: all.formUnion([.message, .attach])
        case .takeover: all.insert(.takeover)
        case .resume: all.insert(.resume)
        }
        if session.canStop { all.insert(.interrupt) }
        if !ended { all.formUnion([.end, .clear, .compact]) }
        return all
    }
}

extension SessionSummary {
    /// What can be done with this chat now: the daemon's list (names this build does not know are skipped), else the rules of an older app.
    public var sessionCapabilities: Set<SessionCapability> {
        guard let capabilities else { return LegacyCapabilities.of(self) }
        return Set(capabilities.compactMap { SessionCapability(rawValue: $0) })
    }

    public func can(_ capability: SessionCapability) -> Bool {
        sessionCapabilities.contains(capability)
    }

    /// Fardesk can write to this chat: reply to it, resume it or take it over. The rest of the actions (Fix it, voice, the terminal command) need that.
    public var isWritable: Bool { can(.message) || can(.resume) || can(.takeover) }

    /// Why Fardesk cannot write to this chat; nil when it can. `agent` names the agent.
    public func readOnlyReason(agent: AgentPresentation) -> String? {
        guard !isWritable else { return nil }
        // Claude Code asks whether to trust a folder before the chat exists: there is nothing to write to yet.
        if waitsAtComputer { return "The chat starts once its question is answered" }
        return agent.isKnown ? "\(agent.displayName) chats are read only here" : "Chats of this agent are read only here"
    }
}
