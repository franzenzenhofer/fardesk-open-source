import Foundation

public struct MessageRequest: Codable, Sendable, Hashable {
    public let text: String
    /// Attachment ids from `POST /v1/sessions/:id/attachments`; absent on the wire when none.
    public let attachments: [String]?
    /// A UUID string made once per queued message and sent again on every resend: a machine that knows the field drops
    /// a repeat within the session and answers as if delivered. Absent on the wire when none (older apps, the CLI).
    public let clientMessageId: String?

    public init(text: String, attachments: [String]? = nil, clientMessageId: String? = nil) {
        self.text = text
        self.attachments = attachments
        self.clientMessageId = clientMessageId
    }
}

/// Contract name `PermissionRequest`: the body that decides a pending permission.
public struct PermissionDecisionRequest: Codable, Sendable, Hashable {
    public let decision: PermissionDecision
    /// The feedback for `revise`; absent on the wire for every other decision.
    public let message: String?

    public init(decision: PermissionDecision, message: String? = nil) {
        self.decision = decision
        self.message = message
    }
}

public struct AnswerRequest: Codable, Sendable, Hashable {
    public let option: String
    /// One answer per question in order (multi-select: the chosen labels joined with ", "); absent for one question.
    public let answers: [String]?
    /// One note per question in order, null where there is none; only for a machine with "question-notes".
    public let notes: [String?]?

    public init(option: String, answers: [String]? = nil, notes: [String?]? = nil) {
        self.option = option
        self.answers = answers
        self.notes = notes
    }
}

/// Body of `POST /v1/sessions/:id/questions/:qid/chat`: "Chat about this" with an optional first line to Claude.
public struct ChatRequest: Codable, Sendable, Hashable {
    public let message: String?

    public init(message: String? = nil) {
        self.message = message
    }
}

/// Body that sends a prompt to the coordinator session.
/// `clientMessageId` (optional, #325): the outbox id, the same on every try; a daemon that knows it runs a repeated id
/// once, an older one ignores it.
public struct CoordinatorRequest: Codable, Sendable, Hashable {
    public let prompt: String
    public let clientMessageId: String?

    public init(prompt: String, clientMessageId: String? = nil) {
        self.prompt = prompt
        self.clientMessageId = clientMessageId
    }
}

/// Contract name `CoordinatorState`: the coordinator session of this machine, or none yet.
/// The key is always present: `{"sessionId": null}` when no coordinator session exists.
public struct CoordinatorState: Codable, Sendable, Hashable {
    public let sessionId: String?
    /// That session's status, also once it ended (feature `coordinator-status`); nil from an older daemon or without a session.
    public let status: SessionStatus?

    public init(sessionId: String?, status: SessionStatus? = nil) {
        self.sessionId = sessionId
        self.status = status
    }

    private enum CodingKeys: String, CodingKey {
        case sessionId, status
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        sessionId = try c.decode(String?.self, forKey: .sessionId)
        status = try c.decodeIfPresent(SessionStatus.self, forKey: .status)
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(sessionId, forKey: .sessionId)
        try c.encodeIfPresent(status, forKey: .status)
    }
}

public struct MuteRequest: Codable, Sendable, Hashable {
    public let muted: Bool

    public init(muted: Bool) {
        self.muted = muted
    }
}

/// `POST /v1/sessions/:id/attention/dismiss` (feature `dismiss-attention`, #260): dismisses exactly the wait
/// `attentionId` names; the computer refuses (409) a wait that is over.
public struct DismissAttentionRequest: Codable, Sendable, Hashable {
    public let attentionId: String

    public init(attentionId: String) {
        self.attentionId = attentionId
    }
}

/// `POST /v1/sessions/:id/model`: `model` is always sent; nil = the default model.
public struct SetModelRequest: Codable, Sendable, Hashable {
    public let model: String?

    public init(model: String?) {
        self.model = model
    }

    public init(from decoder: any Decoder) throws {
        model = try decoder.container(keyedBy: CodingKeys.self).decode(String?.self, forKey: .model)
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(model, forKey: .model)
    }

    private enum CodingKeys: String, CodingKey { case model }
}

public struct NewSessionRequest: Codable, Sendable, Hashable {
    public let cwd: String
    /// The first message; nil = the chat starts empty and waits for it (feature "start-empty").
    public let prompt: String?
    /// The id the new chat gets, picked by the app so it can open the chat at once (feature "start-empty"); nil = the daemon picks.
    public let sessionId: String?
    public let worktree: Bool
    public let model: String?
    /// Absent = the machine's default (config `owned.permissionMode`, "Ask" unless the owner changed it).
    public let permissionMode: PermissionMode?
    /// The name of one of `Machine.homes`; absent = the machine's first home.
    public let home: String?
    /// true: the chat starts in a visible terminal window on the machine (feature "open-terminal"); absent = in the daemon.
    public let terminal: Bool?
    /// The id of the agent that runs the chat (one of `Machine.agents` with the capability "start"); absent = the machine's default agent.
    public let agent: String?

    public init(
        cwd: String, prompt: String?, worktree: Bool, model: String?, permissionMode: PermissionMode? = nil, home: String? = nil,
        terminal: Bool? = nil, agent: String? = nil, sessionId: String? = nil
    ) {
        self.cwd = cwd
        self.prompt = prompt
        self.sessionId = sessionId
        self.worktree = worktree
        self.model = model
        self.permissionMode = permissionMode
        self.home = home
        self.terminal = terminal
        self.agent = agent
    }

    /// The same request for a chat that starts empty under `id` (feature "start-empty").
    public func startingEmpty(as id: String) -> NewSessionRequest {
        NewSessionRequest(
            cwd: cwd, prompt: nil, worktree: worktree, model: model, permissionMode: permissionMode, home: home,
            terminal: terminal, agent: agent, sessionId: id)
    }

    /// The same request for a chat that starts with its first message (an agent or a machine without "start-empty"):
    /// no id, the daemon picks it, so an older daemon gets the request it always got.
    public func startingWith(firstMessage text: String) -> NewSessionRequest {
        NewSessionRequest(
            cwd: cwd, prompt: text, worktree: worktree, model: model, permissionMode: permissionMode, home: home,
            terminal: terminal, agent: agent)
    }

    private enum CodingKeys: String, CodingKey {
        case cwd, prompt, sessionId, worktree, model, permissionMode, home, terminal, agent
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        cwd = try c.decode(String.self, forKey: .cwd)
        prompt = try c.decodeIfPresent(String.self, forKey: .prompt)
        sessionId = try c.decodeIfPresent(String.self, forKey: .sessionId)
        worktree = try c.decode(Bool.self, forKey: .worktree)
        model = try c.decode(String?.self, forKey: .model)
        permissionMode = try c.decodeIfPresent(PermissionMode.self, forKey: .permissionMode)
        home = try c.decodeIfPresent(String.self, forKey: .home)
        terminal = try c.decodeIfPresent(Bool.self, forKey: .terminal)
        agent = try c.decodeIfPresent(String.self, forKey: .agent)
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(cwd, forKey: .cwd)
        try c.encodeIfPresent(prompt, forKey: .prompt)
        try c.encodeIfPresent(sessionId, forKey: .sessionId)
        try c.encode(worktree, forKey: .worktree)
        try c.encode(model, forKey: .model)
        try c.encodeIfPresent(permissionMode, forKey: .permissionMode)
        try c.encodeIfPresent(home, forKey: .home)
        try c.encodeIfPresent(terminal, forKey: .terminal)
        try c.encodeIfPresent(agent, forKey: .agent)
    }
}

public struct DeviceRequest: Codable, Sendable, Hashable {
    public let apnsToken: String
    public let environment: APNsEnvironment
    public let name: String
    public let notifications: [NotificationType]

    public init(apnsToken: String, environment: APNsEnvironment, name: String, notifications: [NotificationType]) {
        self.apnsToken = apnsToken
        self.environment = environment
        self.name = name
        self.notifications = notifications
    }
}
