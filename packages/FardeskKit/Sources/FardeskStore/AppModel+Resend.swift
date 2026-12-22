import FardeskModels
import Foundation

/// Resend on an own bubble (#241): the same words and files go out again as a new message, on the path the composer
/// of that chat takes. The new bubble shows at once and can be discarded while it is queued: that is the undo.
public enum ResendWords {
    public static let title = "Resend"
    public static let symbol = "arrow.uturn.forward"
    /// Said while the files of the row are loaded back from the computer (#462).
    public static let preparing = "Preparing to resend..."

    /// What is said when files of the row could not be loaded from the computer and the message went without them.
    static func sentWithout(_ missing: [AttachedFile]) -> String { "Sent without \(count(missing))" }

    /// What is said when nothing is left to send: the row had only files and none could be loaded.
    static func notSent(_ missing: [AttachedFile]) -> String {
        "Not sent: \(missing.count == 1 ? "the" : "the \(missing.count)") \(noun(missing)) could not be loaded"
    }

    private static func count(_ missing: [AttachedFile]) -> String { "\(missing.count) \(noun(missing))" }

    private static func noun(_ missing: [AttachedFile]) -> String {
        let pictures = missing.allSatisfy { $0.kind == .image }
        return switch (pictures, missing.count == 1) {
        case (true, true): "picture"
        case (true, false): "pictures"
        case (false, true): "file"
        case (false, false): "files"
        }
    }
}

extension FeedBlock {
    /// The words and files of an own row that Resend sends again; nil for every other row and for a `/clear` or
    /// `/compact` row (sent again it would clear or compact the chat, not repeat a message).
    var resendable: (text: String, files: [AttachedFile])? {
        guard case .user(_, let text, let files, _) = self else { return nil }
        let command = text.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: " ", maxSplits: 1).first.map(String.init)
        if command == OutgoingMessage.clearCommand || command == OutgoingMessage.compactCommand { return nil }
        // A message of files only went with the attachments-only line: sent again, that line comes back by itself.
        let words = !files.isEmpty && text == OutgoingMessage.attachmentsOnlyText ? "" : text
        guard !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !files.isEmpty else { return nil }
        return (words, files)
    }
}

/// One Resend: the row of one chat.
struct ResendKey: Hashable {
    let ref: SessionRef
    let rowID: String
}

extension AppModel {
    /// True from the tap on Resend until the row's files are here.
    public func isPreparingResend(_ block: FeedBlock, in ref: SessionRef) -> Bool {
        preparingResends[ResendKey(ref: ref, rowID: block.id)] != nil
    }

    /// The path a resent message takes: the one the composer of the chat takes.
    enum ResendRoute: Equatable {
        /// `submit`: a reply (also to the Coordinator's own chat, whose delivery asks it again once it ended).
        case reply
        /// `resumeAndSend`: a stopped chat resumes first.
        case resume
        /// `askCoordinatorQueued`: the Coordinator has no chat yet.
        case coordinatorStart
    }

    /// Nil where the composer is off: a chat that runs in its terminal (Take over), a read-only chat, an unknown chat.
    func resendRoute(in ref: SessionRef) -> ResendRoute? {
        if ref.isPendingCoordinator { return .coordinatorStart }
        guard let session = sessionOrBrowsed(ref) else { return nil }
        switch ComposerMode(session: session, agents: agents(on: ref.machineID)) {
        case .composer: return .reply
        case .resume: return isCoordinator(ref) ? .reply : .resume
        case .takeover, .readOnly: return nil
        }
    }

    /// True when the long-press menu of this row offers Resend: an own row (not `/clear`, not `/compact`) in a chat
    /// whose composer is on. The demo shows it greyed (`AppFeature.composer`).
    public func canResend(_ block: FeedBlock, in ref: SessionRef) -> Bool {
        block.resendable != nil && resendRoute(in: ref) != nil
    }

    /// Sends an own row again as a new message: its words, and its files loaded back from the computer that stored
    /// them. A file that cannot be loaded is left out and the chat says so ("Sent without 1 picture"); when nothing is
    /// left, nothing is sent and the chat says that. A second tap while the files load is the same Resend.
    /// `.cleared` names the chat to show when a resume moved it.
    @discardableResult
    public func resend(_ block: FeedBlock, in ref: SessionRef) async -> SubmitResult {
        guard isAvailable(.composer), let row = block.resendable, resendRoute(in: ref) != nil else { return .failed }
        let key = ResendKey(ref: ref, rowID: block.id)
        if let running = preparingResends[key] { return await running.value }
        let run = Task { await sendAgain(row, as: key) }
        preparingResends[key] = run
        return await run.value
    }

    private func sendAgain(_ row: (text: String, files: [AttachedFile]), as key: ResendKey) async -> SubmitResult {
        let ref = key.ref
        // The Coordinator's screen without a chat shows the notices of the list.
        let scope: NoticeScope = ref.isPendingCoordinator ? .list : .session(ref)
        let (attachments, missing) = await loadAttachments(of: row.files, in: ref, saying: scope)
        preparingResends[key] = nil
        if row.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, attachments.isEmpty {
            // Nothing left to send: the notice carries no message, so Fix it repairs the chat itself.
            tell(ResendWords.notSent(missing), failed: true, in: scope, repair: .chat(ref))
            return .failed
        }
        // Looked up again: the chat may have changed while the files loaded.
        guard let route = resendRoute(in: ref) else { return .failed }
        let before = Set(outbox.messages.map(\.id))
        let result = await send(OutgoingMessage(text: row.text, attachments: attachments), on: route, to: ref)
        guard !missing.isEmpty, result != .failed else { return result }
        let shown: NoticeScope = if case .cleared(let moved) = result { .session(moved) } else { scope }
        // The message went out but without the missing file: Fix it is scoped to that message, so recovering it never
        // sends the text again (#559).
        let resent = outbox.messages.first { !before.contains($0.id) }
        tell(ResendWords.sentWithout(missing), failed: true, in: shown, repair: resent.map { .message($0.ref, $0.id) })
        return result
    }

    /// The row's files from the computer, and those that could not be loaded. The chat says it is preparing meanwhile.
    private func loadAttachments(
        of files: [AttachedFile], in ref: SessionRef, saying scope: NoticeScope
    ) async -> ([OutgoingAttachment], [AttachedFile]) {
        guard !files.isEmpty else { return ([], []) }
        let preparing = ActionFeedback(text: ResendWords.preparing, state: .running)
        showNotice(preparing, in: scope)
        var attachments: [OutgoingAttachment] = []
        var missing: [AttachedFile] = []
        for file in files {
            if let data = try? await attachmentData(in: ref, path: file.path) {
                attachments.append(OutgoingAttachment(source: .data(data), mediaType: Self.mediaType(of: file), filename: file.displayName))
            } else {
                missing.append(file)
            }
        }
        // Another notice that took its place stays.
        if notices[scope] == preparing { dismissNotice(in: scope) }
        return (attachments, missing)
    }

    private func send(_ message: OutgoingMessage, on route: ResendRoute, to ref: SessionRef) async -> SubmitResult {
        switch route {
        case .reply: return await submit(message, to: ref)
        case .resume: return await resumeAndSend(message, in: ref)
        case .coordinatorStart:
            askCoordinatorQueued(message, on: ref.machineID)
            return .sent
        }
    }

    /// The media type the daemon stored a file under, read from the extension it gave the file.
    static func mediaType(of file: AttachedFile) -> String {
        switch (file.path as NSString).pathExtension.lowercased() {
        case "png": "image/png"
        case "jpg", "jpeg": "image/jpeg"
        case "heic": "image/heic"
        case "m4a": "audio/m4a"
        case "wav": "audio/wav"
        default: ComposerFileRules.fallbackMediaType
        }
    }
}
