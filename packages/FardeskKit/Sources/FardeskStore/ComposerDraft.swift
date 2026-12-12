import Foundation

/// Whose draft: one chat, or the Coordinator, which keeps one draft across its conversations (also before its first).
public enum DraftKey: Hashable, Codable, Sendable {
    case chat(machineID: UUID, sessionID: String)
    case coordinator

    public init(_ ref: SessionRef) {
        self = .chat(machineID: ref.machineID, sessionID: ref.sessionID)
    }

    func belongs(to machineID: UUID) -> Bool {
        guard case .chat(let id, _) = self else { return false }
        return id == machineID
    }
}

/// One picture, file or voice recording the composer held and did not send: the bytes the composer would send (a picture
/// already downscaled and encoded), never an original from the photo library.
public struct DraftAttachment: Equatable, Sendable, Identifiable {
    public enum Kind: String, Codable, Sendable {
        case picture
        case file
        /// A voice recording (#415); kept only while "Attach voice recording" is on. Stored apart in the index
        /// (`DraftEntry`), so an older build that knows only pictures and files still reads it.
        case audio
    }

    public let id: UUID
    public let kind: Kind
    public let name: String
    public let mediaType: String
    public let data: Data

    public init(id: UUID, kind: Kind, name: String, mediaType: String, data: Data) {
        self.id = id
        self.kind = kind
        self.name = name
        self.mediaType = mediaType
        self.data = data
    }

    var record: DraftFileRecord {
        DraftFileRecord(id: id, kind: kind, name: name, mediaType: mediaType, size: data.count)
    }
}

/// What a composer holds and has not sent: its text, pictures, files and voice recordings. A message in the outbox is not
/// a draft.
public struct ComposerDraft: Equatable, Sendable {
    public var text: String
    public var attachments: [DraftAttachment]

    public init(text: String = "", attachments: [DraftAttachment] = []) {
        self.text = text
        self.attachments = attachments
    }

    /// Nothing worth keeping: no attachment and no text but spaces (what Send would not send either).
    public var isEmpty: Bool {
        attachments.isEmpty && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
}
