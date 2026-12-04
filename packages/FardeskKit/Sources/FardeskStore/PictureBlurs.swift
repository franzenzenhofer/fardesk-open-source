import CoreGraphics
import Foundation

/// The blurred previews of pictures: a ThumbHash string (feature "picture-preview") decoded to a small image of at
/// most 32 pixels a side, which a view stretches over the picture's reserved size. Decoded off the main thread, kept by
/// the string.
public final class PictureBlurs: Sendable {
    /// A blur is about 4 KB decoded: 128 of them are half a megabyte and cover the pictures of a long chat, so
    /// scrolling back never decodes one again.
    public static let memoryCount = 128
    /// What stays in the background: the blurs of a few screens.
    public static let backgroundCount = 32
    public static let shared = PictureBlurs()

    /// The longest ThumbHash the decoder reads: header and every factor of the largest layout fit in 43 bytes.
    static let readableBytes = 64
    /// The shortest one: three header bytes, the two of the luminance layout, and at least one factor.
    static let shortestBytes = 6

    private let memory: BoundedCache<String, CGImage>

    public init(memoryCount: Int = PictureBlurs.memoryCount) {
        memory = BoundedCache(limit: memoryCount, backgroundLimit: min(Self.backgroundCount, memoryCount))
    }

    /// The blur when it is already decoded; a view draws this on its first frame.
    public func cached(_ blur: String) -> CGImage? { memory.value(for: blur) }

    /// The blur decoded once off the main thread, then from memory; nil for a string that is no ThumbHash.
    @concurrent
    public func image(_ blur: String) async -> CGImage? {
        if let known = cached(blur) { return known }
        guard let decoded = Self.decode(blur) else { return nil }
        memory.set(decoded, for: blur)
        return decoded
    }

    /// How many decoded blurs are in memory now.
    public var count: Int { memory.count }

    /// Lets most decoded blurs go when the app leaves the screen.
    public func shrinkForBackground() { memory.shrinkForBackground() }

    /// Decodes on the calling thread. The decoder reads its bytes without bounds checks, so the string is checked
    /// first and padded with zeros to the longest length it can read.
    public static func decode(_ blur: String) -> CGImage? {
        guard let bytes = Data(base64Encoded: blur), bytes.count >= shortestBytes, bytes.count <= readableBytes else { return nil }
        var padded = Data(bytes)
        padded.append(Data(count: readableBytes - bytes.count))
        let (width, height, rgba) = thumbHashToRGBA(hash: padded)
        return image(width: width, height: height, rgba: rgba)
    }

    private static func image(width: Int, height: Int, rgba: Data) -> CGImage? {
        guard width > 0, height > 0, rgba.count == width * height * 4, let provider = CGDataProvider(data: rgba as CFData),
            let space = CGColorSpace(name: CGColorSpace.sRGB)
        else { return nil }
        return CGImage(
            width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4, space: space,
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.last.rawValue), provider: provider, decode: nil,
            shouldInterpolate: true, intent: .defaultIntent
        )
    }
}
