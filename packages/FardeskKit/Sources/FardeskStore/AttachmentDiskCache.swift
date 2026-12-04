import CryptoKit
import Foundation

/// The rules of the message pictures' disk cache. Pure: the file work is `ImageDiskStore`, the loading is `AttachmentPictures`.
public enum AttachmentDiskCache {
    /// The most the cached pictures may take on disk: above it the oldest are removed (150 MB).
    public static let byteLimit = 150_000_000
    /// JPEG quality of a cached picture.
    public static let jpegQuality = 0.8

    /// The file for a picture key (machine, chat and path of the stored file): a hash, so no path character can matter.
    public static func fileName(forKey key: String) -> String {
        SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined() + ".jpg"
    }

    /// The files to delete so the rest fits `limit`: oldest first, until the total is at most `limit`.
    public static func victims(in files: [DiskFile], limit: Int = byteLimit) -> [String] {
        var total = files.reduce(0) { $0 + $1.size }
        var removed: [String] = []
        for file in files.sorted(by: { ($0.modified, $0.name) < ($1.modified, $1.name) }) where total > limit {
            removed.append(file.name)
            total -= file.size
        }
        return removed
    }
}
