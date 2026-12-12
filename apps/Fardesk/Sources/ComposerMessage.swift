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
    /// The recording read into memory when it ended (`VoiceClip`): its temporary file is gone already, so nothing waits
    /// on disk however late the outbox uploads it.
    var audio: VoiceClip?
    var images: [ComposerImage]
    var files: [ComposerFile]

    init(text: String, audio: VoiceClip? = nil, images: [ComposerImage] = [], files: [ComposerFile] = []) {
        self.text = text
        self.audio = audio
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
            attachments.append(OutgoingAttachment(source: .data(audio.data), mediaType: VoiceClip.mediaType, filename: audio.name))
        }
        return OutgoingMessage(text: text, attachments: attachments)
    }
}

/// What the reply field holds, the restore of its draft that may still run (#414), and the line under it (a refused
/// file, a file of the draft that could not be read). One value, so the draft keeping and the field share it.
struct ComposerFieldState {
    var contents = ComposerContents<ComposerImage, ComposerFile>()
    var restore = DraftRestoreGate()
    var notice: String?
}
