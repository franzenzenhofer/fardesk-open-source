import Foundation

public struct Machine: Codable, Sendable, Hashable {
    public let contractVersion: ContractVersion
    public let name: String
    public let hostname: String
    public let os: MachineOS
    /// The Linux distribution, the ID of the machine's os-release ("ubuntu", "arch", "fedora"; feature `osDistro`); nil on
    /// macOS and from an older daemon.
    public let distro: String?
    public let version: String
    public let claudeVersion: String?
    public let sessionsCount: Int
    public let models: [String]
    public let ghosttyAutomation: GhosttyAutomation
    /// False when the machine's `owned.allowBypass` is off: it refuses sessions in bypassPermissions.
    public let allowBypass: Bool
    /// True where the Coordinator runs (the hub, or a computer without a hub); false on a member and where
    /// `coordinator.enabled` is false.
    public let coordinatorEnabled: Bool
    /// The names of the machine's Claude homes (accounts), in config order; the first is the default of new sessions.
    public let homes: [String]
    /// Tailscale on that machine, as the daemon read it last.
    public let tailscale: TailscaleStatus
    /// What the daemon can do, by name (`MachineFeature`); empty for a daemon that predates the list.
    public let features: [String]
    /// The state of the last update; nil for a daemon without self-update.
    public let update: MachineUpdate?
    /// What the daemon found wrong on this machine; nil for a daemon without "machine-health".
    public let health: MachineHealth?
    /// What people call this machine (feature `machineDisplayName`); nil = it is shown under `name`, which stays its identity.
    public let displayName: String?
    /// How the machine sends pushes (feature `pushRelay`); nil for a daemon without the feature, which pushes directly.
    public let pushMode: PushMode?
    /// The coding agents of the machine (feature `agentCapabilities`); nil for an older daemon: the app then assumes Claude, and Codex where sessions say so.
    public let agents: [AgentInfo]?
}

/// `Machine.tailscale`: whether Tailscale runs on a machine (the daemon reads it every 30 s).
public struct TailscaleStatus: Codable, Sendable, Hashable {
    public enum State: String, TolerantEnum {
        case running, stopped, needsLogin = "needs-login", notInstalled = "not-installed", unknown
    }

    public let state: State
}

extension Machine {
    private enum CodingKeys: String, CodingKey {
        case contractVersion, name, hostname, os, distro, version, claudeVersion, sessionsCount, models, ghosttyAutomation
        case allowBypass, coordinatorEnabled, homes, tailscale, features, update, health, displayName, pushMode, agents
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        contractVersion = try c.decode(ContractVersion.self, forKey: .contractVersion)
        name = try c.decode(String.self, forKey: .name)
        hostname = try c.decode(String.self, forKey: .hostname)
        os = try c.decode(MachineOS.self, forKey: .os)
        distro = try c.decodeIfPresent(String.self, forKey: .distro)
        version = try c.decode(String.self, forKey: .version)
        claudeVersion = try c.decode(String?.self, forKey: .claudeVersion)
        sessionsCount = try c.decode(Int.self, forKey: .sessionsCount)
        models = try c.decode([String].self, forKey: .models)
        ghosttyAutomation = try c.decode(GhosttyAutomation.self, forKey: .ghosttyAutomation)
        allowBypass = try c.decode(Bool.self, forKey: .allowBypass)
        coordinatorEnabled = try c.decode(Bool.self, forKey: .coordinatorEnabled)
        homes = try c.decode([String].self, forKey: .homes)
        tailscale = try c.decode(TailscaleStatus.self, forKey: .tailscale)
        features = try c.decode([String].self, forKey: .features, default: [])
        update = try c.decodeIfPresent(MachineUpdate.self, forKey: .update)
        health = try c.decodeIfPresent(MachineHealth.self, forKey: .health)
        displayName = try c.decodeIfPresent(String.self, forKey: .displayName)
        pushMode = try c.decodeIfPresent(PushMode.self, forKey: .pushMode)
        agents = try c.decodeIfPresent([AgentInfo].self, forKey: .agents)
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(contractVersion, forKey: .contractVersion)
        try c.encode(name, forKey: .name)
        try c.encode(hostname, forKey: .hostname)
        try c.encode(os, forKey: .os)
        try c.encodeIfPresent(distro, forKey: .distro)
        try c.encode(version, forKey: .version)
        try c.encode(claudeVersion, forKey: .claudeVersion)
        try c.encode(sessionsCount, forKey: .sessionsCount)
        try c.encode(models, forKey: .models)
        try c.encode(ghosttyAutomation, forKey: .ghosttyAutomation)
        try c.encode(allowBypass, forKey: .allowBypass)
        try c.encode(coordinatorEnabled, forKey: .coordinatorEnabled)
        try c.encode(homes, forKey: .homes)
        try c.encode(tailscale, forKey: .tailscale)
        try c.encode(features, forKey: .features)
        try c.encodeIfPresent(update, forKey: .update)
        try c.encodeIfPresent(health, forKey: .health)
        try c.encodeIfPresent(displayName, forKey: .displayName)
        try c.encodeIfPresent(pushMode, forKey: .pushMode)
        try c.encodeIfPresent(agents, forKey: .agents)
    }

    /// The same machine under another display name (nil = shown under `name`).
    public func withDisplayName(_ displayName: String?) -> Machine {
        copy(health: health, displayName: displayName)
    }

    /// The same machine with the health the daemon answered after a repair.
    public func withHealth(_ health: MachineHealth) -> Machine {
        copy(health: health, displayName: displayName)
    }

    private func copy(health: MachineHealth?, displayName: String?) -> Machine {
        Machine(
            contractVersion: contractVersion, name: name, hostname: hostname, os: os, distro: distro, version: version,
            claudeVersion: claudeVersion, sessionsCount: sessionsCount, models: models,
            ghosttyAutomation: ghosttyAutomation, allowBypass: allowBypass, coordinatorEnabled: coordinatorEnabled,
            homes: homes, tailscale: tailscale, features: features, update: update, health: health, displayName: displayName,
            pushMode: pushMode, agents: agents
        )
    }
}

public struct SessionSummary: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let title: String
    public let cwd: String
    public let status: SessionStatus
    public let waitingFor: WaitingReason?
    public let owned: Bool
    public let replyMode: ReplyMode
    public let canStop: Bool
    public let summary: String
    public let model: String?
    public let pid: Int?
    /// Which coding agent runs the session (the list shows its mark): the agents this app knows, else `.unknown`.
    public var agent: AgentKind { AgentKind(rawValue: agentID) ?? .unknown }
    /// The agent's own id as the daemon sent it, also for an agent this app has never heard of.
    public let agentID: String
    /// What can be done with this chat right now (feature `agentCapabilities`), the names as sent: a name this app does not know is ignored by its readers. nil for an older daemon.
    public let capabilities: [String]?
    /// Background jobs (a background command, subagent or monitor) still running after the turn ended; 0 when none.
    public let background: Int
    /// The name of the Claude home (account) the session lives in, never its path.
    public let home: String?
    /// A var so the list can show a mute at once and put it back when the machine refuses.
    public var muted: Bool
    /// The mode of the session's last turn; nil when its transcript has none.
    public let permissionMode: PermissionMode?
    /// Size of the conversation (tokens re-read when it continues); nil when unknown.
    public let contextTokens: Int?
    /// When the prompt cache of the last turn goes cold; nil when unknown.
    public let cacheExpiresAt: Date?
    /// When the last turn ended; nil when unknown or right after a compaction (added in 4.2.0, optional to read).
    public let lastTurnAt: Date?
    /// Since when a "working" session has not moved for longer than the daemon's stall limit; nil when it moves or the daemon is older (optional to read).
    /// A var so the app can drop a stall that came with the start of a turn (`MachineState`, #236).
    public var stalledSince: Date?
    /// For an ended session: what it was doing when it stopped; nil otherwise or from an older daemon (optional to read).
    public let endedWhile: EndedWhile?
    /// The chat's tasklist in order; nil when it has none or the daemon is older than feature "tasklist" (optional to read).
    public let tasks: [SessionTask]?
    public let startedAt: Date
    public var updatedAt: Date
    /// The user's name, colour and pin.
    public var label: SessionLabel = .none
    /// The daemon's automatic colour for this session (one of the presets); nil when it has none yet.
    public var autoColor: LabelColor?
    /// Chats of one project (git repository, else folder) and the chats made from them share this opaque key (feature
    /// `chat-family`, #242), so the list gives them one family look. nil: no family, or a daemon older than the feature.
    public var family: String?
    /// The id of the chat's current wait at the computer (feature `dismiss-attention`, #260): the same for the whole
    /// wait, new for every new one. nil when it waits for nothing there, or from an older daemon. A var so a test can
    /// stand in a wait that is over.
    public var attentionId: String?
    /// The owner dismissed this wait from a phone: the chat still waits at the computer but needs nobody. A var so the
    /// row shows a Dismiss at once and puts it back when the computer refuses.
    public var attentionDismissed = false
}

extension SessionSummary {
    private enum CodingKeys: String, CodingKey {
        case id, title, cwd, status, waitingFor, owned, replyMode, canStop
        case summary, model, pid, agent, capabilities, background, home, muted, permissionMode, contextTokens, cacheExpiresAt, lastTurnAt, stalledSince, endedWhile, tasks, startedAt, updatedAt, label, autoColor, family
        case attentionId, attentionDismissed
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = try c.decode(String.self, forKey: .title)
        cwd = try c.decode(String.self, forKey: .cwd)
        status = try c.decode(SessionStatus.self, forKey: .status)
        waitingFor = try c.decode(WaitingReason?.self, forKey: .waitingFor)
        owned = try c.decode(Bool.self, forKey: .owned)
        replyMode = try c.decode(ReplyMode.self, forKey: .replyMode)
        canStop = try c.decode(Bool.self, forKey: .canStop)
        summary = try c.decode(String.self, forKey: .summary)
        model = try c.decode(String?.self, forKey: .model)
        pid = try c.decode(Int?.self, forKey: .pid)
        agentID = try c.decode(String.self, forKey: .agent)
        capabilities = try c.decodeIfPresent([String].self, forKey: .capabilities)
        background = try c.decode(Int.self, forKey: .background)
        home = try c.decode(String?.self, forKey: .home)
        muted = try c.decode(Bool.self, forKey: .muted)
        permissionMode = try c.decodeIfPresent(PermissionMode.self, forKey: .permissionMode)
        contextTokens = try c.decodeIfPresent(Int.self, forKey: .contextTokens)
        cacheExpiresAt = try c.decodeIfPresent(Date.self, forKey: .cacheExpiresAt)
        lastTurnAt = try c.decodeIfPresent(Date.self, forKey: .lastTurnAt)
        stalledSince = try c.decodeIfPresent(Date.self, forKey: .stalledSince)
        endedWhile = try c.decodeIfPresent(EndedWhile.self, forKey: .endedWhile)
        tasks = try c.decodeIfPresent([SessionTask].self, forKey: .tasks)
        startedAt = try c.decode(Date.self, forKey: .startedAt)
        updatedAt = try c.decode(Date.self, forKey: .updatedAt)
        label = try c.decode(SessionLabel.self, forKey: .label, default: .none)
        autoColor = try c.decode(LabelColor?.self, forKey: .autoColor)
        // Tolerant: a family that does not read as text is no family, never a failed list.
        family = c.tolerant(String.self, forKey: .family).flatMap { $0.isEmpty ? nil : $0 }
        // Tolerant: an id that does not read as text is no id (no Dismiss), a mark that is not `true` is no dismissal.
        attentionId = c.tolerant(String.self, forKey: .attentionId).flatMap { $0.isEmpty ? nil : $0 }
        attentionDismissed = c.tolerant(Bool.self, forKey: .attentionDismissed, default: false)
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(title, forKey: .title)
        try c.encode(cwd, forKey: .cwd)
        try c.encode(status, forKey: .status)
        try c.encode(waitingFor, forKey: .waitingFor)
        try c.encode(owned, forKey: .owned)
        try c.encode(replyMode, forKey: .replyMode)
        try c.encode(canStop, forKey: .canStop)
        try c.encode(summary, forKey: .summary)
        try c.encode(model, forKey: .model)
        try c.encode(pid, forKey: .pid)
        try c.encode(agentID, forKey: .agent)
        try c.encodeIfPresent(capabilities, forKey: .capabilities)
        try c.encode(background, forKey: .background)
        try c.encode(home, forKey: .home)
        try c.encode(muted, forKey: .muted)
        try c.encode(permissionMode, forKey: .permissionMode)
        try c.encode(contextTokens, forKey: .contextTokens)
        try c.encode(cacheExpiresAt, forKey: .cacheExpiresAt)
        try c.encode(lastTurnAt, forKey: .lastTurnAt)
        try c.encodeIfPresent(stalledSince, forKey: .stalledSince)
        try c.encodeIfPresent(endedWhile, forKey: .endedWhile)
        try c.encodeIfPresent(tasks, forKey: .tasks)
        try c.encode(startedAt, forKey: .startedAt)
        try c.encode(updatedAt, forKey: .updatedAt)
        try c.encode(label, forKey: .label)
        try c.encode(autoColor, forKey: .autoColor)
        try c.encodeIfPresent(family, forKey: .family)
        try c.encodeIfPresent(attentionId, forKey: .attentionId)
        if attentionDismissed { try c.encode(true, forKey: .attentionDismissed) }
    }
}
