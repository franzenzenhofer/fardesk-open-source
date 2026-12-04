import FardeskModels
import Foundation

/// The routes that act on one session: messages, files, stop and resume, labels, images, answers, a new session.
extension FardeskAPI {
    // MARK: Session actions

    /// The ask to a hub to keep the message while its computer is away (feature `hub-message-queue`, #261). A hub that
    /// can answers 202 with `heldOnHub`; an older hub and a computer reached without a hub never read it.
    public static let hubQueueHeader = "X-Fardesk-Hub-Queue"

    /// Sends a message; with a `clientMessageId` it always asks a hub to keep it while the computer is away.
    @discardableResult
    public func message(
        sessionID: String, text: String, attachments: [String]? = nil, clientMessageId: String? = nil
    ) async throws -> MessageResult {
        let body = try json(MessageRequest(text: text, attachments: attachments, clientMessageId: clientMessageId))
        let ask = clientMessageId == nil ? [:] : [Self.hubQueueHeader: "1"]
        return try await send(APIRequest(
            method: .post, segments: ["v1", "sessions", sessionID, "message"], body: body, headers: ask, timeout: Self.sendTimeout
        ))
    }

    public func stop(sessionID: String) async throws {
        let _: OkResult = try await post(["v1", "sessions", sessionID, "stop"])
    }

    /// Ends the session's process; with `closeTab` also its terminal pane or tab.
    @discardableResult
    public func kill(sessionID: String, closeTab: Bool = false) async throws -> KillResult {
        try await post(["v1", "sessions", sessionID, "kill"], KillRequest(closeTab: closeTab))
    }

    /// Stores raw bytes under the session's attachments folder on the machine; send the id with the message. One request
    /// with the whole file as its body; URLSession counts the bytes it sent, and `progress` hears each count.
    public func uploadAttachment(
        sessionID: String, data: Data, mediaType: String, filename: String?, progress: @escaping @Sendable (Int64) -> Void
    ) async throws -> AttachmentResult {
        let headers = filename.map { ["X-Fardesk-Filename": Self.headerSafe($0)] } ?? [:]
        let request = APIRequest(
            method: .post, segments: ["v1", "sessions", sessionID, "attachments"],
            body: data, contentType: mediaType, headers: headers, timeout: Self.slowTimeout, progress: progress
        )
        return try await send(request)
    }

    /// The bytes of a stored attachment, found by the exact path the daemon wrote into the message.
    public func attachment(sessionID: String, path: String) async throws -> Data {
        try await sendRaw(
            APIRequest(
                method: .get, segments: ["v1", "sessions", sessionID, "attachment"],
                query: [URLQueryItem(name: "path", value: path)], timeout: Self.slowTimeout
            )
        )
    }

    public func resume(sessionID: String) async throws -> ActionResult {
        try await post(["v1", "sessions", sessionID, "resume"], timeout: Self.slowTimeout)
    }

    public func takeover(sessionID: String) async throws -> ActionResult {
        try await post(["v1", "sessions", sessionID, "takeover"], timeout: Self.slowTimeout)
    }

    public func fork(sessionID: String) async throws -> ActionResult {
        try await post(["v1", "sessions", sessionID, "fork"], timeout: Self.slowTimeout)
    }

    /// Ending a chat the machine runs takes a moment before the window opens: the long timeout.
    public func openInTerminal(sessionID: String) async throws -> ActionResult {
        try await post(["v1", "sessions", sessionID, "terminal"], timeout: Self.slowTimeout)
    }

    /// Starts a fresh conversation in the session (`/clear`); the result is the new session id.
    public func clear(sessionID: String) async throws -> ActionResult {
        try await post(["v1", "sessions", sessionID, "clear"], timeout: Self.slowTimeout)
    }

    /// Asks Claude to write a summary and continue from it (`/compact`); the result is the session to continue in.
    public func compact(sessionID: String) async throws -> ActionResult {
        try await post(["v1", "sessions", sessionID, "compact"], timeout: Self.compactTimeout)
    }

    public func mute(sessionID: String, muted: Bool) async throws {
        let _: OkResult = try await post(["v1", "sessions", sessionID, "mute"], MuteRequest(muted: muted))
    }

    public func dismissAttention(sessionID: String, attentionID: String) async throws {
        let _: OkResult = try await post(["v1", "sessions", sessionID, "attention", "dismiss"], DismissAttentionRequest(attentionId: attentionID))
    }

    public func setModel(sessionID: String, model: String?) async throws -> ActionResult {
        try await post(["v1", "sessions", sessionID, "model"], SetModelRequest(model: model))
    }

    public func label(sessionID: String, _ request: LabelRequest) async throws {
        let _: OkResult = try await post(["v1", "sessions", sessionID, "label"], request)
    }

    /// Waits for one model call on the machine, so it gets the long timeout.
    public func generateName(sessionID: String) async throws -> NameResult {
        try await send(APIRequest(method: .post, segments: ["v1", "sessions", sessionID, "name"], timeout: Self.slowTimeout))
    }

    /// Gives the chat its own image (JPEG or PNG, at most 2 MB); the result is its content hash.
    public func setImage(sessionID: String, data: Data, mediaType: String) async throws -> ImageResult {
        let request = APIRequest(
            method: .post, segments: ["v1", "sessions", sessionID, "image"],
            body: data, contentType: mediaType, timeout: Self.slowTimeout
        )
        return try await send(request)
    }

    public func clearImage(sessionID: String) async throws {
        let _: OkResult = try await post(["v1", "sessions", sessionID, "image", "clear"])
    }

    /// The bytes of the chat's own image; a chat without one answers not found.
    public func image(sessionID: String) async throws -> Data {
        try await sendRaw(APIRequest(method: .get, segments: ["v1", "sessions", sessionID, "image"], timeout: Self.slowTimeout))
    }

    public func hide(sessionID: String) async throws {
        let _: OkResult = try await post(["v1", "sessions", sessionID, "hide"])
    }

    public func unhide(sessionID: String) async throws {
        let _: OkResult = try await post(["v1", "sessions", sessionID, "unhide"])
    }

    public func hiddenSessions() async throws -> [HiddenSession] {
        let list: HiddenSessionList = try await send(APIRequest(method: .get, segments: ["v1", "sessions", "hidden"]))
        return list.sessions
    }

    public func decide(sessionID: String, requestID: String, decision: PermissionDecision, message: String?) async throws {
        let body = PermissionDecisionRequest(decision: decision, message: message)
        let _: OkResult = try await post(["v1", "sessions", sessionID, "permission", requestID], body)
    }

    public func answer(sessionID: String, requestID: String, request: AnswerRequest) async throws {
        let _: OkResult = try await post(["v1", "sessions", sessionID, "answer", requestID], request)
    }

    public func chatAboutQuestion(sessionID: String, requestID: String, message: String?) async throws {
        let _: OkResult = try await post(["v1", "sessions", sessionID, "questions", requestID, "chat"], ChatRequest(message: message))
    }

    public func answerDialog(sessionID: String, requestID: String, answer: String) async throws {
        let _: OkResult = try await post(["v1", "sessions", sessionID, "dialog", requestID], DialogAnswerRequest(answer: answer))
    }

    public func screenDialog(sessionID: String) async throws -> ScreenDialogResult {
        try await send(APIRequest(method: .get, segments: ["v1", "sessions", sessionID, "screen-dialog"]))
    }

    public func answerScreenDialog(sessionID: String, _ request: ScreenDialogAnswerRequest) async throws {
        let _: OkResult = try await post(["v1", "sessions", sessionID, "screen-dialog"], request)
    }

    public func newSession(_ request: NewSessionRequest) async throws -> ActionResult {
        try await post(["v1", "sessions", "new"], request, timeout: Self.slowTimeout)
    }

    /// Header values must be one line of plain ASCII.
    private static func headerSafe(_ name: String) -> String {
        let ascii = name.unicodeScalars.map { $0.isASCII && $0.value >= 32 ? Character($0) : "_" }
        return String(ascii)
    }
}
