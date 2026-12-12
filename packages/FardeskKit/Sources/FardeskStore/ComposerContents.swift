import Foundation

/// Everything the reply field holds and has not sent: text, pictures and files (`ComposerAttachments`) and voice
/// recordings (`PendingVoice`). One value, so a send takes it whole, a refused send puts it back whole (#328), and the
/// one send rule sees all of it (#413). Generic over the app's picture and file types.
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

    public init(text: String = "", attachments: Attachments = Attachments(), voice: PendingVoice = PendingVoice()) {
        self.text = text
        self.attachments = attachments
        self.voice = voice
    }

    /// The one rule for the Send button, Return and Stop and send (`ComposerSendRule.canSend`).
    public func canSend(ready: Bool) -> Bool {
        ComposerSendRule.canSend(
            text: text, attachmentCount: attachments.pictures.count + attachments.files.count,
            hasAudio: !voice.isEmpty, ready: ready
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
