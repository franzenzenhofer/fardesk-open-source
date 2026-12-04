import CoreGraphics
import FardeskStore
import Foundation
import UniformTypeIdentifiers

/// One picture attached in the composer, already downscaled and encoded for sending.
struct ComposerImage: Identifiable, Sendable {
    /// Also the id of the picture in the chat's draft (`DraftStore`).
    let id: UUID
    /// JPEG (quality 0.85) bytes, or PNG bytes when a PNG source is smaller that way; longest side at most 2048 pixels.
    let data: Data
    /// `.jpeg` or `.png`.
    let type: UTType
    /// The same pixels decoded once, for the thumbnail.
    let preview: CGImage

    init(id: UUID = UUID(), data: Data, type: UTType, preview: CGImage) {
        self.id = id
        self.data = data
        self.type = type
        self.preview = preview
    }

    var mediaType: String { type.preferredMIMEType ?? "image/jpeg" }
}

/// One file of any kind attached in the composer, read into memory (at most 20 MB).
struct ComposerFile: Identifiable, Sendable {
    /// Also the id of the file in the chat's draft (`DraftStore`).
    let id: UUID
    let data: Data
    let name: String
    /// The system's preferred media type for the file, or `application/octet-stream`.
    let mediaType: String

    init(id: UUID = UUID(), data: Data, name: String, mediaType: String) {
        self.id = id
        self.data = data
        self.name = name
        self.mediaType = mediaType
    }
}

/// What the composer hands to its `send` closure: the typed or dictated text, the voice recording
/// when "Attach voice recording" is on, the attached pictures and the attached files.
struct ComposerMessage: Sendable {
    var text: String
    /// AAC .m4a in the temporary directory; nil when no recording was made or attached.
    var audio: URL?
    /// The recording read into memory when the message is made, so the temp file can go as soon as the message is
    /// accepted, however late the outbox uploads it.
    var audioData: Data?
    var images: [ComposerImage]
    var files: [ComposerFile]

    init(text: String, audio: URL? = nil, audioData: Data? = nil, images: [ComposerImage] = [], files: [ComposerFile] = []) {
        self.text = text
        self.audio = audio
        self.audioData = audioData
        self.images = images
        self.files = files
    }
}

extension ComposerMessage {
    /// The text with its pictures (JPEG or PNG), files and the voice recording (m4a), when present. Each picture's
    /// decoded preview goes into the picture cache here, so the sent thumbnail draws in its first frame.
    var outgoing: OutgoingMessage {
        var attachments = images.enumerated().map { index, image in
            OutgoingAttachment(
                source: .data(image.data),
                mediaType: image.mediaType,
                filename: OutgoingAttachment.pictureFilename(number: index + 1, mediaType: image.mediaType),
                previewKey: SentPictureKey.remember(image.preview, imageID: image.id, in: .shared)
            )
        }
        attachments += files.map {
            OutgoingAttachment(source: .data($0.data), mediaType: $0.mediaType, filename: $0.name)
        }
        if let audio {
            let source = audioData.map(OutgoingAttachment.Source.data) ?? .file(audio)
            attachments.append(OutgoingAttachment(source: source, mediaType: "audio/m4a", filename: audio.lastPathComponent))
        }
        return OutgoingMessage(text: text, attachments: attachments)
    }
}

extension AppModel {
    /// Uploads the pictures and the recording to the session's machine, then sends the text with them.
    @discardableResult
    func send(_ message: ComposerMessage, to ref: SessionRef) async -> Bool {
        guard await BiometricGate.confirm(.send) else { return false }
        return await send(message.outgoing, to: ref)
    }
}
