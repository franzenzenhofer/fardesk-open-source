import CoreGraphics
import Foundation

public enum AttachmentPictureError: Error, Equatable, Sendable {
    case undecodable
}

/// The pictures under messages: a memory cache for the first frame, a disk cache that survives app starts, and one
/// fetch per key however many thumbnails ask at once. Decoding and encoding run on the calling task's thread: call
/// `load` from a view's task, never block the main actor on it.
public final class AttachmentPictures: @unchecked Sendable {
    /// Longest side of a decoded picture: sharp in the full screen sheet, small enough to keep many.
    public static let maxPixelSize = 1600
    private static let bytesPerPixel = 4
    /// Decoded still pictures in memory: 16, as in the specification of a fast chat (a screen shows at most a handful;
    /// the disk cache has the rest), and never more than the 96 MB the cache held before it counted pictures.
    public static let memoryCount = 16
    /// What stays in memory while the app is in the background: the pictures of about one screen.
    public static let backgroundCount = 4
    private static let memoryLimit = 96_000_000

    private let disk: ImageDiskStore
    private let byteLimit: Int
    private let memory: BoundedCache<String, CGImage>
    private let lock = NSLock()
    private var inFlight: [String: Task<CGImage, any Error>] = [:]

    public init(folder: URL, byteLimit: Int = AttachmentDiskCache.byteLimit, memoryCount: Int = AttachmentPictures.memoryCount) {
        disk = ImageDiskStore(folder: folder)
        self.byteLimit = byteLimit
        memory = BoundedCache(limit: memoryCount, backgroundLimit: min(Self.backgroundCount, memoryCount), costLimit: Self.memoryLimit) { image in
            image.width * image.height * Self.bytesPerPixel
        }
    }

    /// The picture when it is in memory; thumbnails draw this on their first frame.
    public func cached(_ key: String) -> CGImage? { memory.value(for: key) }

    /// How many decoded pictures are in memory now.
    public var memoryCountNow: Int { memory.count }

    /// Keeps a picture that never goes to disk (a message still on this device).
    public func remember(_ image: CGImage, for key: String) {
        memory.set(image, for: key)
    }

    /// Lets most decoded pictures go when the app leaves the screen; the disk cache keeps them all.
    public func shrinkForBackground() { memory.shrinkForBackground() }

    /// The cache key of a picture stored on a machine: the machine, the chat and the file's path there.
    public static func storedKey(machineID: UUID, sessionID: String, path: String) -> String {
        "\(machineID.uuidString)/\(sessionID)\(path)"
    }

    /// Keeps the bytes of a picture this device has just sent under the key of its stored copy, in memory and on
    /// disk, so the chat shows it without fetching megabytes back from the machine. Bytes that are no picture are
    /// left alone (a later load asks the machine). Call it off the main actor.
    public func keep(_ data: Data, for key: String) {
        guard let image = Self.decode(data) else { return }
        if let jpeg = ImageCodec.jpeg(image, quality: AttachmentDiskCache.jpegQuality) {
            disk.write(jpeg, named: AttachmentDiskCache.fileName(forKey: key))
        }
        remember(image, for: key)
    }

    /// Decodes and downsizes bytes to what the cache keeps.
    public static func decode(_ data: Data) -> CGImage? { ImageCodec.downscaled(from: data, longSide: maxPixelSize) }

    /// Memory, then disk, then one fetch through `fetch` (the machine). The bytes are kept on disk downscaled.
    public func load(_ key: String, fetch: @escaping @Sendable () async throws -> Data) async throws -> CGImage {
        if let hit = cached(key) { return hit }
        let task = lock.withLock { () -> Task<CGImage, any Error> in
            if let running = inFlight[key] { return running }
            let started = Task.detached(priority: .utility) { [self] in try await resolve(key, fetch: fetch) }
            inFlight[key] = started
            return started
        }
        return try await task.value
    }

    private func resolve(_ key: String, fetch: @Sendable () async throws -> Data) async throws -> CGImage {
        defer { lock.withLock { inFlight[key] = nil } }
        let name = AttachmentDiskCache.fileName(forKey: key)
        if let stored = disk.image(named: name) {
            remember(stored, for: key)
            return stored
        }
        guard let image = Self.decode(try await fetch()) else { throw AttachmentPictureError.undecodable }
        if let jpeg = ImageCodec.jpeg(image, quality: AttachmentDiskCache.jpegQuality) {
            disk.write(jpeg, named: name)
            AttachmentDiskCache.victims(in: disk.files(), limit: byteLimit).forEach(disk.remove(named:))
        }
        remember(image, for: key)
        return image
    }
}
