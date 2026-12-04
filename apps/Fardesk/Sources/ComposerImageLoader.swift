import FardeskStore
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Turns picked or pasted image bytes into a `ComposerImage`: downscaled to 2048 px on the longest side
/// (never upscaled), upright, JPEG 0.85; a PNG source stays PNG only when that is the smaller file.
enum ComposerImageLoader {
    static func make(from source: Data) -> ComposerImage? {
        guard let reader = CGImageSourceCreateWithData(source as CFData, nil),
            let properties = CGImageSourceCopyPropertiesAtIndex(reader, 0, nil) as? [CFString: Any],
            let width = properties[kCGImagePropertyPixelWidth] as? Int,
            let height = properties[kCGImagePropertyPixelHeight] as? Int
        else { return nil }
        let fitted = ComposerImageSizing.fittedSize(width: width, height: height)
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: max(fitted.width, fitted.height),
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(reader, 0, options as CFDictionary) else { return nil }
        guard let jpeg = encode(image, as: .jpeg) else { return nil }
        let sourceType = CGImageSourceGetType(reader) as String?
        if ComposerImageSizing.keepsPNG(sourceTypeIdentifier: sourceType), let png = encode(image, as: .png),
            ComposerImageSizing.pngIsSmaller(pngBytes: png.count, jpegBytes: jpeg.count) {
            return ComposerImage(data: png, type: .png, preview: image)
        }
        return ComposerImage(data: jpeg, type: .jpeg, preview: image)
    }

    static func encode(_ image: CGImage, as type: UTType) -> Data? {
        let output = NSMutableData()
        guard let writer = CGImageDestinationCreateWithData(output, type.identifier as CFString, 1, nil) else {
            return nil
        }
        let options: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: ComposerImageSizing.jpegQuality]
        CGImageDestinationAddImage(writer, image, options as CFDictionary)
        return CGImageDestinationFinalize(writer) ? output as Data : nil
    }
}
