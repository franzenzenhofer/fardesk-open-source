import CoreGraphics
import Foundation

/// The picture-cache key of a picture that is still on this device (a message on its way). The composer stores its
/// decoded preview under the key it gives the attachment, so the sent thumbnail finds it in its first frame.
public enum SentPictureKey {
    private static let prefix = "local/"

    /// Stores the composer's decoded preview and returns the key to put on the attachment.
    public static func remember(_ preview: CGImage, imageID: UUID, in pictures: AttachmentPictures) -> String {
        let key = "image/\(imageID.uuidString)"
        pictures.remember(preview, for: cacheKey(key))
        return key
    }

    /// The key the thumbnail of this attachment asks for: the composer's, or one made of the message and the index.
    public static func key(for attachment: OutgoingAttachment, messageID: UUID, index: Int) -> String {
        attachment.previewKey ?? "\(messageID.uuidString)/\(index)"
    }

    /// The cache key itself, as `AttachmentImageSource.local` builds it.
    public static func cacheKey(_ key: String) -> String { prefix + key }
}
