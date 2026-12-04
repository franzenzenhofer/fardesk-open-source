import CoreGraphics
import FardeskStore
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// The composer's pictures and files as draft attachments and back. A picture is kept as the bytes the composer would
/// send; coming back, the same bytes are used again and only the thumbnail is decoded, off the main thread.
enum ComposerDraftParts {
    struct Restored: Sendable {
        var images: [ComposerImage] = []
        var files: [ComposerFile] = []
    }

    static func draft(text: String, images: [ComposerImage], files: [ComposerFile]) -> ComposerDraft {
        let pictures = images.map {
            DraftAttachment(id: $0.id, kind: .picture, name: "picture", mediaType: $0.mediaType, data: $0.data)
        }
        let others = files.map { DraftAttachment(id: $0.id, kind: .file, name: $0.name, mediaType: $0.mediaType, data: $0.data) }
        return ComposerDraft(text: text, attachments: pictures + others)
    }

    /// The draft's attachments as the composer holds them. Pictures already in `reusing` are not decoded again; bytes
    /// that are no picture any more are left out.
    static func restore(_ attachments: [DraftAttachment], reusing images: [ComposerImage]) async -> Restored {
        let held = Dictionary(images.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return await Task.detached(priority: .userInitiated) {
            var restored = Restored()
            for attachment in attachments {
                switch attachment.kind {
                case .picture:
                    if let image = held[attachment.id] ?? picture(attachment) { restored.images.append(image) }
                case .file:
                    restored.files.append(
                        ComposerFile(id: attachment.id, data: attachment.data, name: attachment.name, mediaType: attachment.mediaType))
                }
            }
            return restored
        }.value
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
