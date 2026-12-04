import CoreGraphics
import FardeskStore
import Foundation

/// Decoding, downscaling and JPEG encoding of a chat's own image. Pure functions with no UI types, so they run
/// on any thread; callers keep them off the main thread.
enum ChatImageCodec {
    /// What the daemon gets: the long side at most this many pixels.
    static let uploadLongSide = 512
    static let uploadQuality = 0.8
    /// What the list shows and the disk cache keeps: a square of this many pixels.
    static let cacheSide = 192
    static let cacheQuality = 0.8

    /// The picked or photographed image as a JPEG for upload: long side at most 512 px, quality 0.8.
    static func uploadJPEG(from data: Data) -> Data? {
        guard let image = ImageCodec.downscaled(from: data, longSide: uploadLongSide) else { return nil }
        return ImageCodec.jpeg(image, quality: uploadQuality)
    }

    /// The centre square of the image at `cacheSide` px, ready to draw in the list.
    static func square(from data: Data) -> CGImage? {
        guard let image = ImageCodec.downscaled(from: data, longSide: cacheSide * 2) else { return nil }
        return square(image, side: cacheSide)
    }

    private static func square(_ image: CGImage, side: Int) -> CGImage? {
        guard let context = CGContext(
            data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        ) else { return nil }
        let scale = CGFloat(side) / CGFloat(min(image.width, image.height))
        let width = CGFloat(image.width) * scale
        let height = CGFloat(image.height) * scale
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: (CGFloat(side) - width) / 2, y: (CGFloat(side) - height) / 2, width: width, height: height))
        return context.makeImage()
    }
}
