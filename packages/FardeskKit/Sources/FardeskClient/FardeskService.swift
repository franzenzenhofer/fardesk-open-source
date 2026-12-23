import FardeskModels
import Foundation

/// Everything the app asks of one machine once it is signed in: reading sessions and acting on them. The HTTP client
/// (`FardeskAPI`) is the real implementation; the demo world in `FardeskDemo` is the second one, so the app can show
/// every screen without a computer. Login, pairing, devices, telemetry, the hub and the live stream are not here:
/// they only exist for a real machine.
public protocol FardeskService: Sendable {
    func machine() async throws -> Machine
    /// Sets or clears (nil) the machine's display name; needs "machine-display-name". `conflict` when another machine has the name.
    func renameMachine(name: String?) async throws -> Machine
    func sessions() async throws -> [SessionSummary]
    /// Every session of the machine (`scope=all`), for the "Older chats" screen.
    func allSessions() async throws -> [SessionSummary]
    func activity(sessionID: String, before: String?, limit: Int?) async throws -> ActivityPage
    func detail(sessionID: String, activityID: String) async throws -> ActivityDetail
    func recentFolders() async throws -> RecentFolders
    /// The folder finder of the New chat sheet: a name searches, a path ("/...", "~/...") lists the folders inside it
    /// (feature "folder-browse").
    func searchFolders(query: String, limit: Int?) async throws -> FolderSearch

    @discardableResult
    func message(sessionID: String, text: String, attachments: [String]?, clientMessageId: String?) async throws -> MessageResult
    /// What became of a message the computer answered `queued` (feature `queued-watch`); nil when it does not know the id.
    func queuedMessageStatus(sessionID: String, clientMessageId: String) async throws -> QueuedMessageStatus?
    func stop(sessionID: String) async throws
    @discardableResult
    func kill(sessionID: String, closeTab: Bool) async throws -> KillResult
    /// Stores a file for the session; `progress` hears how many bytes of `data` the system has sent so far, as it sends them.
    func uploadAttachment(
        sessionID: String, data: Data, mediaType: String, filename: String?, progress: @escaping @Sendable (Int64) -> Void
    ) async throws -> AttachmentResult
    func attachment(sessionID: String, path: String) async throws -> Data
    func resume(sessionID: String) async throws -> ActionResult
    func takeover(sessionID: String) async throws -> ActionResult
    func fork(sessionID: String) async throws -> ActionResult
    /// Moves the chat into a visible terminal window on its computer (feature "open-terminal").
    func openInTerminal(sessionID: String) async throws -> ActionResult
    func clear(sessionID: String) async throws -> ActionResult
    func compact(sessionID: String) async throws -> ActionResult
    func mute(sessionID: String, muted: Bool) async throws
    /// Dismisses the chat's wait at the computer `attentionID` for every device (feature "dismiss-attention"); nothing
    /// reaches the computer's dialog. `conflict` when that wait is over.
    func dismissAttention(sessionID: String, attentionID: String) async throws
    /// Changes the model of a running chat (feature "change-model"); nil = the default. The row shows it after the next answer.
    func setModel(sessionID: String, model: String?) async throws -> ActionResult
    func label(sessionID: String, _ request: LabelRequest) async throws
    /// The Generate button: the machine names the chat "project: current task" and stores it. Needs "generate-name".
    func generateName(sessionID: String) async throws -> NameResult
    func setImage(sessionID: String, data: Data, mediaType: String) async throws -> ImageResult
    func clearImage(sessionID: String) async throws
    func image(sessionID: String) async throws -> Data
    /// Removes a stopped chat from the list, or brings it back; the list of removed ones is for Settings.
    func hide(sessionID: String) async throws
    func unhide(sessionID: String) async throws
    func hiddenSessions() async throws -> [HiddenSession]
    /// `message` is the feedback of a plan answered with `revise`; nil for every other decision.
    func decide(sessionID: String, requestID: String, decision: PermissionDecision, message: String?) async throws
    /// `answers` (one per question) are sent only to a machine with "question-parts", `notes` only to one with
    /// "question-notes"; `option` is then the first answer.
    func answer(sessionID: String, requestID: String, request: AnswerRequest) async throws
    /// "Chat about this": hands the question to the chat, with an optional first line to Claude. Needs "question-notes".
    func chatAboutQuestion(sessionID: String, requestID: String, message: String?) async throws
    func answerDialog(sessionID: String, requestID: String, answer: String) async throws
    /// The dialog no request describes, read from the chat's terminal (feature "screen-dialogs"); its text goes to the
    /// card only, never into a notification, a log, telemetry or a report.
    func screenDialog(sessionID: String) async throws -> ScreenDialogResult
    /// Types the chosen digit, only into the very dialog the card showed (`conflict` otherwise, nothing typed).
    func answerScreenDialog(sessionID: String, _ request: ScreenDialogAnswerRequest) async throws
    func newSession(_ request: NewSessionRequest) async throws -> ActionResult
    func notifications() async throws -> NotificationState
    func pauseNotifications(minutes: Int) async throws -> NotificationState
    func coordinatorState() async throws -> CoordinatorState
    /// `clientMessageId`: the outbox id of the prompt, the same on a resend (#325); nil for a prompt no outbox keeps.
    func askCoordinator(prompt: String, clientMessageId: String?) async throws -> ActionResult
    /// What the Coordinator keeps about its owner (feature "coordinator-chat"), and the two ways to take it back: one line,
    /// or everything, its history included.
    func coordinatorMemory() async throws -> CoordinatorMemory
    func forgetCoordinatorNote(id: String) async throws
    func forgetCoordinator() async throws
    /// Asks macOS (once) whether the daemon may drive Ghostty, and answers what it found.
    func probeGhostty() async throws -> GhosttyProbeResult
}

extension FardeskAPI: FardeskService {}

extension FardeskService {
    /// The upload when nobody shows its progress.
    public func uploadAttachment(sessionID: String, data: Data, mediaType: String, filename: String?) async throws -> AttachmentResult {
        try await uploadAttachment(sessionID: sessionID, data: data, mediaType: mediaType, filename: filename) { _ in }
    }

    public func answer(sessionID: String, requestID: String, option: String) async throws {
        try await answer(sessionID: sessionID, requestID: requestID, request: AnswerRequest(option: option))
    }

    public func answer(sessionID: String, requestID: String, option: String, answers: [String]?) async throws {
        try await answer(sessionID: sessionID, requestID: requestID, request: AnswerRequest(option: option, answers: answers))
    }

    public func decide(sessionID: String, requestID: String, decision: PermissionDecision) async throws {
        try await decide(sessionID: sessionID, requestID: requestID, decision: decision, message: nil)
    }

    /// A prompt that is asked once and never sent again (the CLI, Fix it, a picture request): no client message id.
    public func askCoordinator(prompt: String) async throws -> ActionResult {
        try await askCoordinator(prompt: prompt, clientMessageId: nil)
    }
}
