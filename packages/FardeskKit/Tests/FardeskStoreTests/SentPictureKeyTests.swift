import CoreGraphics
import FardeskStore
import Foundation
import Testing

struct SentPictureKeyTests {
    private func pictures() -> AttachmentPictures {
        AttachmentPictures(folder: URL.temporaryDirectory.appending(path: "sent-pictures-\(UUID().uuidString)", directoryHint: .isDirectory))
    }

    private func smallImage() throws -> CGImage {
        let context = try #require(CGContext(
            data: nil, width: 8, height: 6, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        ))
        return try #require(context.makeImage())
    }

    @Test func theRememberedPreviewIsInMemoryUnderTheKeyTheThumbnailAsksFor() throws {
        let store = pictures()
        let preview = try smallImage()
        let imageID = UUID()
        let key = SentPictureKey.remember(preview, imageID: imageID, in: store)
        let attachment = OutgoingAttachment(source: .data(Data([1])), mediaType: "image/jpeg", filename: "picture-1.jpg", previewKey: key)
        let asked = SentPictureKey.cacheKey(SentPictureKey.key(for: attachment, messageID: UUID(), index: 0))
        let hit = try #require(store.cached(asked))
        #expect(hit.width == 8 && hit.height == 6, "the first frame has the real size: no spinner, no height jump")
    }

    @Test func anAttachmentWithoutAPreviewKeyFallsBackToTheMessageAndIndex() {
        let attachment = OutgoingAttachment(source: .data(Data([1])), mediaType: "image/png", filename: "a.png")
        let message = UUID()
        #expect(SentPictureKey.key(for: attachment, messageID: message, index: 2) == "\(message.uuidString)/2")
        #expect(attachment.previewKey == nil)
    }

    @Test func twoPicturesOfOneMessageGetTwoKeys() throws {
        let store = pictures()
        let first = SentPictureKey.remember(try smallImage(), imageID: UUID(), in: store)
        let second = SentPictureKey.remember(try smallImage(), imageID: UUID(), in: store)
        #expect(first != second)
    }
}
