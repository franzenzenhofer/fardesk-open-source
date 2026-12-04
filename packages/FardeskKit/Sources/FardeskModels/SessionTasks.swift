/// The state of one item of a chat's tasklist (Claude Code's task tools).
public enum TaskState: String, TolerantEnum {
    case pending
    case inProgress = "in_progress"
    case completed
    case unknown
}

/// One item of the tasklist a chat carries (`SessionSummary.tasks`, feature "tasklist").
public struct SessionTask: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let subject: String
    public let status: TaskState
    /// The present-tense form of the subject ("Running the tests"), when Claude gave one.
    public let activeForm: String?

    public init(id: String, subject: String, status: TaskState, activeForm: String? = nil) {
        self.id = id
        self.subject = subject
        self.status = status
        self.activeForm = activeForm
    }
}
