/// What can be done with a chat of a coding agent (`SessionSummary.capabilities`, `AgentInfo.capabilities`, feature
/// `agentCapabilities`). The app decides every button, swipe and reply field by these, never by the agent's name.
/// A name this build does not know decodes to `unknown`; readers of the raw lists skip such names.
public enum SessionCapability: String, TolerantEnum, CaseIterable {
    case list, read, detail, live, message, attach, interrupt, end, approve, answer
    case questionChat = "question-chat"
    case dialog, start, resume, takeover, fork
    case openTerminal = "open-terminal"
    case clear, compact, name
    /// The chat's model can be changed while it runs (`POST /v1/sessions/:id/model`, feature "change-model").
    case model
    case unknown
}
