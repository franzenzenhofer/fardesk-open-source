import CoreGraphics
import FardeskStore
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// The composer's pictures, files and recordings as draft attachments and back. A picture is kept as the bytes the
/// composer would send; coming back, the same bytes are used again and only the thumbnail is decoded, off the main thread.
enum ComposerDraftParts {
    struct Restored: Sendable {
        var images: [ComposerImage] = []
        var files: [ComposerFile] = []
        var clips: [VoiceClip] = []
        /// Saved pictures whose bytes no longer decode: named in the line under the field (#414).
        var undecodable: [String] = []
    }

    static func draft(_ contents: ComposerContents<ComposerImage, ComposerFile>) -> ComposerDraft {
        let pictures = contents.attachments.pictures.map {
            DraftAttachment(id: $0.id, kind: .picture, name: "picture", mediaType: $0.mediaType, data: $0.data)
        }
        let others = contents.attachments.files.map {
            DraftAttachment(id: $0.id, kind: .file, name: $0.name, mediaType: $0.mediaType, data: $0.data)
        }
        return ComposerDraft(text: contents.text, attachments: pictures + others + contents.voice.clips.map(\.draftAttachment))
    }

    /// The draft's attachments as the composer holds them. Pictures already in `reusing` are not decoded again.
    static func restore(_ attachments: [DraftAttachment], reusing images: [ComposerImage]) async -> Restored {
        let held = Dictionary(images.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return await Task.detached(priority: .userInitiated) {
            var restored = Restored()
            for attachment in attachments {
                switch attachment.kind {
                case .picture:
                    if let image = held[attachment.id] ?? picture(attachment) {
                        restored.images.append(image)
                    } else {
                        restored.undecodable.append(attachment.name)
                    }
                case .file:
                    restored.files.append(
                        ComposerFile(id: attachment.id, data: attachment.data, name: attachment.name, mediaType: attachment.mediaType))
                case .audio:
                    if let clip = VoiceClip(attachment) { restored.clips.append(clip) }
                }
            }
            return restored
        }.value
    }

    /// The line for what of a restored draft did not come back (gone from disk, or a picture that no longer decodes).
    static func unreadableNotice(_ restored: RestoredDraft?, undecodable: [String]) -> String? {
        var missing = Dictionary(grouping: restored?.unreadable ?? [], by: \.kind).mapValues { $0.map(\.name) }
        missing[.picture, default: []] += undecodable
        return DraftRestoreWords.unreadable(missing.filter { !$0.value.isEmpty })
    }

    private static func picture(_ attachment: DraftAttachment) -> ComposerImage? {
        let options = [kCGImageSourceShouldCacheImmediately: true] as CFDictionary
        guard let source = CGImageSourceCreateWithData(attachment.data as CFData, nil),
            let preview = CGImageSourceCreateImageAtIndex(source, 0, options)
        else { return nil }
        let type = UTType(mimeType: attachment.mediaType) ?? .jpeg
        return ComposerImage(id: attachment.id, data: attachment.data, type: type, preview: preview)
    }
}
