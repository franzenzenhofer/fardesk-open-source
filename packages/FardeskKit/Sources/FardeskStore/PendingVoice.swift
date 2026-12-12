import Foundation

/// A finished voice recording in the composer: its bytes, read once when the recording ended (the temporary file goes
/// then), so it lives with the draft and needs no file of its own (#415).
public struct VoiceClip: Identifiable, Equatable, Sendable {
    public static let mediaType = "audio/m4a"

    public let id: UUID
    /// The file name it is sent under ("voice-1a2b3c4d.m4a").
    public let name: String
    public let data: Data

    public init(id: UUID = UUID(), name: String, data: Data) {
        self.id = id
        self.name = name
        self.data = data
    }

    /// The clip as a draft attachment, and back (`DraftStore` keeps it next to the draft's pictures and files).
    public var draftAttachment: DraftAttachment {
        DraftAttachment(id: id, kind: .audio, name: name, mediaType: Self.mediaType, data: data)
    }

    public init?(_ attachment: DraftAttachment) {
        guard attachment.kind == .audio else { return nil }
        self.init(id: attachment.id, name: attachment.name, data: attachment.data)
    }
}

/// The recordings that wait in the composer, oldest first (#415). Recording again replaces the newest one, but only once
/// the new recording exists: a cancelled new recording or a refused microphone keeps the old one. A refused message's
/// recording comes back first and nothing is dropped; each message takes exactly one recording.
public struct PendingVoice: Equatable, Sendable {
    public private(set) var clips: [VoiceClip]

    public init(clips: [VoiceClip] = []) {
        self.clips = clips
    }

    public var isEmpty: Bool { clips.isEmpty }

    /// A new recording ended and was read: it takes the place of the newest pending one. The result is the clip it
    /// replaced, if any.
    @discardableResult
    public mutating func commit(_ new: VoiceClip) -> VoiceClip? {
        let replaced = clips.popLast()
        clips.append(new)
        return replaced
    }

    /// The recording of a message that was refused comes back in front: it belongs to the older words (#328).
    public mutating func restoreFailed(_ clip: VoiceClip) {
        guard !clips.contains(where: { $0.id == clip.id }) else { return }
        clips.insert(clip, at: 0)
    }

    /// The recording that goes with the next message: the oldest. The others stay pending for the messages after it.
    public mutating func take() -> VoiceClip? {
        clips.isEmpty ? nil : clips.removeFirst()
    }

    @discardableResult
    public mutating func remove(_ id: UUID) -> VoiceClip? {
        guard let index = clips.firstIndex(where: { $0.id == id }) else { return nil }
        return clips.remove(at: index)
    }

    /// Keeps only the clips whose id is in `ids` (the field moves to another chat's draft).
    public mutating func keepOnly(_ ids: Set<UUID>) {
        clips.removeAll { !ids.contains($0.id) }
    }

    /// A restored draft's clips first, then clips recorded while it loaded; a clip shown when the restore began and
    /// removed since does not come back.
    public mutating func mergeRestored(_ restored: [VoiceClip], shownAtStart: Set<UUID>) {
        let held = Set(clips.map(\.id))
        let removedMeanwhile = shownAtStart.subtracting(held)
        let fromDraft = Set(restored.map(\.id))
        clips = restored.filter { !removedMeanwhile.contains($0.id) } + clips.filter { !fromDraft.contains($0.id) }
    }
}

/// What a finished recording is worth sending: usable bytes (1 byte to the attachment limit, `ComposerFileRules`), or why
/// not, in a line that names it.
public enum VoiceClipCheck {
    public static let noun = "The voice recording"

    /// Nil when the clip may go; else the line for the composer ("The voice recording is empty.").
    public static func refusal(byteCount: Int) -> String? {
        ComposerFileRules.rejection(name: noun, byteCount: byteCount)
    }
}

/// What Stop and send does once the recording ended (#413, `ComposerContents.afterStopAndSend`): send what the
/// composer holds, keep it all in the composer (a restored draft is still loading, or the recording could not be read),
/// or nothing when the composer holds nothing.
public enum VoiceSendDecision: Equatable, Sendable {
    case send
    case keepPending
    case nothing
}
