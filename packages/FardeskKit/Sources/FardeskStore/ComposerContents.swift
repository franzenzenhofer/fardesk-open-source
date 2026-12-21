import Foundation

/// The attachment imports still running for one composer (#548): Send, Return and Stop and send wait while any run, and
/// a result that ends after its chat was left is discarded. Each import is tied to the chat it was started for, so a
/// late file never lands in the next message's draft. Pure: the app only reports into it.
public struct AttachmentImports: Equatable, Sendable {
    public struct Token: Equatable, Sendable {
        public let id: UUID
        let key: DraftKey?
    }

    private var pending: [UUID: DraftKey?] = [:]

    public init() {}

    /// An import of `key` began. Typing stays available; only sending waits.
    public mutating func begin(for key: DraftKey?) -> Token {
        let token = Token(id: UUID(), key: key)
        pending[token.id] = key
        return token
    }

    /// The import of `token` ended. True when its result belongs in the field now: it is still counted and the field
    /// still shows the chat it started for (`current`). False for a stale token or another chat: its result is dropped.
    public mutating func end(_ token: Token, current: DraftKey?) -> Bool {
        guard pending[token.id] != nil else { return false }
        pending[token.id] = nil
        return token.key == current
    }

    /// The field left its chat (or went away): every outstanding import ends and is dropped.
    public mutating func cancelAll() {
        pending.removeAll()
    }

    public var count: Int { pending.count }
    public var isEmpty: Bool { pending.isEmpty }
}

/// Everything the reply field holds and has not sent: text, pictures and files (`ComposerAttachments`), voice
/// recordings (`PendingVoice`) and the imports still running (`AttachmentImports`, #548). One value, so a send takes it
/// whole, a refused send puts it back whole (#328), and the one send rule sees all of it (#413). Generic over the app's
/// picture and file types.
public struct ComposerContents<Picture: Identifiable & Sendable, File: Identifiable & Sendable>: Sendable
where Picture.ID == UUID, File.ID == UUID {
    public typealias Attachments = ComposerAttachments<Picture, File>

    /// What Send took: the message to build, and what to put back when it is refused.
    public struct Sent: Sendable {
        public let text: String
        public let attachments: Attachments
        public let clip: VoiceClip?
    }

    public var text: String
    public var attachments: Attachments
    public var voice: PendingVoice
    /// Imports still running (a photo or file still being read back): sending waits for them (#548).
    public private(set) var imports = AttachmentImports()

    public init(text: String = "", attachments: Attachments = Attachments(), voice: PendingVoice = PendingVoice()) {
        self.text = text
        self.attachments = attachments
        self.voice = voice
    }

    /// Whether an attachment import is still running.
    public var isImporting: Bool { !imports.isEmpty }

    /// An attachment import of `key` began: send waits, typing stays available (#548).
    @discardableResult
    public mutating func beginImport(for key: DraftKey?) -> AttachmentImports.Token {
        imports.begin(for: key)
    }

    /// The import of `token` ended. True when its result belongs here now; a left chat's late result is dropped (#548).
    @discardableResult
    public mutating func endImport(_ token: AttachmentImports.Token, current: DraftKey?) -> Bool {
        imports.end(token, current: current)
    }

    /// The field left its chat: every outstanding import is dropped (#548).
    public mutating func cancelImports() {
        imports.cancelAll()
    }

    /// The one rule for the Send button, Return and Stop and send (`ComposerSendRule.canSend`): nothing while an import
    /// runs or the draft's files are still read back (#548, #414).
    public func canSend(ready: Bool) -> Bool {
        ComposerSendRule.canSend(
            text: text, attachmentCount: attachments.pictures.count + attachments.files.count,
            hasAudio: !voice.isEmpty, ready: ready && !isImporting
        )
    }

    /// Stop and send, once the recording ended and its clip (if any) is pending (#413): send when the one rule allows it;
    /// keep everything in the composer when the draft still loads or this recording could not be read (its words are
    /// not sent without it); nothing when the composer is empty.
    public func afterStopAndSend(audioFailed: Bool, ready: Bool) -> VoiceSendDecision {
        guard canSend(ready: true) else { return .nothing }
        return ready && !audioFailed ? .send : .keepPending
    }

    /// Send was tapped: the text, every picture and file and one recording leave the composer; other recordings stay
    /// pending (one recording per message, #415).
    public mutating func takeForSend() -> Sent {
        let sent = Sent(text: text, attachments: attachments.takeAll(), clip: voice.take())
        text = ""
        return sent
    }

    /// A refused send comes back without overwriting what was typed or added since (#328): its text first, its pictures
    /// and files first, its recording first. The result is how many newer pictures and files no longer fit.
    public mutating func restoreFailed(_ sent: Sent) -> Int {
        text = ComposerSendRule.textAfterFailedSend(current: text, failed: sent.text)
        if let clip = sent.clip { voice.restoreFailed(clip) }
        return attachments.restoreFailed(sent.attachments)
    }

    /// Only what belongs to the draft with these ids stays (the field moves to another chat's draft).
    public mutating func keepOnly(_ ids: Set<UUID>) {
        attachments.keepOnly(ids)
        voice.keepOnly(ids)
    }

    /// The ids of what the field shows: pictures, files and recordings.
    public var ids: Set<UUID> { Set(attachments.ids + voice.clips.map(\.id)) }
}
