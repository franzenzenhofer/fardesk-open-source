import CoreGraphics
import FardeskStore
import Foundation

/// One chat image as it is stored: the chat plus the content hash the daemon reports in the label. A new image
/// has a new hash, so a key never needs invalidating.
struct ChatImageKey: Hashable, Sendable {
    let ref: SessionRef
    let hash: String

    fileprivate var prefix: String { "\(ref.machineID.uuidString)-\(ref.sessionID)-" }
    fileprivate var fileName: String { prefix + hash + ".jpg" }
}

/// The list's chat images: a memory cache rows read synchronously, a disk cache of 192 px square JPEGs in the
/// Caches folder, and one fetch per hash. Decoding and downscaling run off the main thread.
final class ChatImageCache: @unchecked Sendable {
    static let shared = ChatImageCache(folder: URL.cachesDirectory.appending(path: "ChatImages", directoryHint: .isDirectory))
    /// A fetch that failed is tried again only after this long, so a row that scrolls in and out does not hammer a machine.
    static let retryAfter: TimeInterval = 60
    /// Chat images in memory: 128, as the specification's image layer of the chat pictures. One is a 192 px square of
    /// about 150 KB, so 128 are under 20 MB and cover every chat a long list shows.
    static let memoryCount = 128
    /// What stays in the background: the chat images of about one screen of the list.
    static let backgroundCount = 16

    private let disk: ImageDiskStore
    private let memory = BoundedCache<String, CGImage>(limit: ChatImageCache.memoryCount, backgroundLimit: ChatImageCache.backgroundCount)
    private let lock = NSLock()
    private var inFlight: [ChatImageKey: Task<CGImage?, Never>] = [:]
    private var failedAt: [ChatImageKey: Date] = [:]

    init(folder: URL) { disk = ImageDiskStore(folder: folder) }

    /// The image when it is already in memory; rows draw this on their first frame.
    func cached(_ key: ChatImageKey) -> CGImage? { memory.value(for: key.fileName) }

    /// Lets most chat images go when the app leaves the screen; the disk cache keeps them all.
    func shrinkForBackground() { memory.shrinkForBackground() }

    /// Memory, then disk, then one fetch through `fetch` (the model). nil when the chat has no image to show.
    func image(for key: ChatImageKey, fetch: @escaping @Sendable () async -> Data?) async -> CGImage? {
        if let hit = cached(key) { return hit }
        let task = lock.withLock { () -> Task<CGImage?, Never>? in
            if let running = inFlight[key] { return running }
            if let failed = failedAt[key], Date().timeIntervalSince(failed) < Self.retryAfter { return nil }
            let started = Task.detached(priority: .utility) { [self] in await resolve(key, fetch: fetch) }
            inFlight[key] = started
            return started
        }
        return await task?.value
    }

    private func resolve(_ key: ChatImageKey, fetch: @Sendable () async -> Data?) async -> CGImage? {
        var found = disk.image(named: key.fileName)
        if found == nil, let download = await fetch() { found = store(download, for: key) }
        lock.withLock {
            inFlight[key] = nil
            failedAt[key] = found == nil ? Date() : nil
        }
        if let found { memory.set(found, for: key.fileName) }
        return found
    }

    /// Downscales the fetched bytes, keeps the JPEG on disk and drops this chat's older images.
    private func store(_ download: Data, for key: ChatImageKey) -> CGImage? {
        guard let square = ChatImageCodec.square(from: download),
            let jpeg = ImageCodec.jpeg(square, quality: ChatImageCodec.cacheQuality)
        else { return nil }
        for file in disk.files() where file.name.hasPrefix(key.prefix) { disk.remove(named: file.name) }
        disk.write(jpeg, named: key.fileName)
        return square
    }
}
