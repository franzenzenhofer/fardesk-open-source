import Foundation

extension SessionSummary {
    /// What the chat screen shows for a chat this app just created, until the machine lists it (a moment later): an idle,
    /// empty chat in its folder, titled by the folder's name, that takes its first message in the composer.
    ///
    /// A chat of another agent than the default one says what it can do itself: it can be read and it takes a message
    /// (its first message is what starts it). Without that list such a chat counts as read only, and the chat the
    /// owner just made showed "chats are read only here" instead of the reply field (found on the simulator,
    /// 2026-12-01). The machine's own list replaces this one as soon as it lists the chat.
    public static func newChat(id: String, request: NewSessionRequest, at time: Date) -> SessionSummary {
        let folder = URL(fileURLWithPath: request.cwd).lastPathComponent
        let agentID = request.agent ?? AgentKind.defaultID
        let capabilities: [String]? = agentID == AgentKind.defaultID ? nil : SessionCapability.ofANewChat.map(\.rawValue)
        return SessionSummary(
            id: id, title: folder.isEmpty ? request.cwd : folder, cwd: request.cwd, status: .idle, waitingFor: nil,
            owned: request.terminal != true, replyMode: .composer, canStop: false, summary: "", model: request.model, pid: nil,
            agentID: agentID, capabilities: capabilities, background: 0, home: request.home, muted: false,
            permissionMode: request.permissionMode, contextTokens: nil, cacheExpiresAt: nil, lastTurnAt: nil, stalledSince: nil,
            endedWhile: nil, tasks: nil, startedAt: time, updatedAt: time)
    }
}

extension SessionCapability {
    /// What a chat this app is creating can do before the machine lists it.
    static let ofANewChat: [SessionCapability] = [.list, .read, .live, .name, .message]
}
