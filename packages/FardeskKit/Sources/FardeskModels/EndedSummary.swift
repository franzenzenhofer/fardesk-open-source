import Foundation

extension SessionSummary {
    /// The same chat as stopped, for a chat whose machine said it ended while its list no longer shows it (the
    /// Coordinator's own chat): no wait, no process, the reply area offers to resume. The rest stays as it was.
    public func markedEnded() -> SessionSummary {
        var copy = SessionSummary(
            id: id, title: title, cwd: cwd, status: .ended, waitingFor: nil, owned: owned, replyMode: .resume, canStop: false,
            summary: summary, model: model, pid: nil, agentID: agentID, capabilities: nil, background: 0, home: home, muted: muted,
            permissionMode: permissionMode, contextTokens: contextTokens, cacheExpiresAt: cacheExpiresAt, lastTurnAt: lastTurnAt,
            stalledSince: nil, endedWhile: endedWhile, tasks: tasks, startedAt: startedAt, updatedAt: updatedAt)
        copy.label = label
        copy.autoColor = autoColor
        copy.family = family
        return copy
    }
}
