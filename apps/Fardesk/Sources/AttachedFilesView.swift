import FardeskStore
import SwiftUI

/// The files of a user message below its words: pictures as thumbnails, audio and other files as small labelled chips.
struct AttachedFilesView: View {
    @Environment(\.attachmentSession) private var session
    let files: [AttachedFile]

    var body: some View {
        VStack(alignment: .trailing, spacing: FeedMetrics.fileSpacing) {
            ForEach(files) { file in
                if file.kind == .image, let session {
                    AttachmentThumbnail(source: .stored(session, path: file.path), name: file.displayName, picture: file.picture)
                } else {
                    AttachmentChip(name: file.displayName, symbolName: file.kind.chipSymbol)
                }
            }
        }
    }
}

/// A small pill with a symbol and a file name.
struct AttachmentChip: View {
    let name: String
    let symbolName: String

    var body: some View {
        Label(name, systemImage: symbolName)
            .font(.subheadline)
            .lineLimit(1)
            .truncationMode(.middle)
            .padding(.horizontal, FeedMetrics.chipPadding.leading)
            .padding(.vertical, FeedMetrics.chipPadding.top)
            .background(Fill.chip, in: .capsule)
            .accessibilityIdentifier("attachment-chip")
    }
}

/// The attachments of a message still on its way: the local picture, or a chip for sound and files.
struct PendingAttachmentsView: View {
    let message: PendingMessage

    var body: some View {
        VStack(alignment: .trailing, spacing: FeedMetrics.fileSpacing) {
            ForEach(Array(message.message.attachments.enumerated()), id: \.offset) { index, attachment in
                let kind = AttachedFile.Kind(mediaType: attachment.mediaType)
                if kind == .image {
                    let key = SentPictureKey.key(for: attachment, messageID: message.id, index: index)
                    AttachmentThumbnail(source: .local(attachment, key: key), name: attachment.filename)
                } else {
                    AttachmentChip(name: attachment.filename, symbolName: kind.chipSymbol)
                }
            }
        }
    }
}
