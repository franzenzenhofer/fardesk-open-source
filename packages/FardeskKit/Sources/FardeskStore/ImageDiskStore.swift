import CoreGraphics
import Foundation
import ImageIO

/// One cached file on disk: what the trim rule needs to know.
public struct DiskFile: Equatable, Sendable {
    public let name: String
    public let modified: Date
    public let size: Int

    public init(name: String, modified: Date, size: Int) {
        self.name = name
        self.modified = modified
        self.size = size
    }
}

/// A folder of JPEG files named by the caller (the Caches folder in the app). Every call is a plain file operation:
/// callers run them off the main thread. A missing folder or file is an empty cache, never an error.
public struct ImageDiskStore: Sendable {
    public let folder: URL

    public init(folder: URL) { self.folder = folder }

    /// The decoded picture, or nil when it is not cached. A hit counts as use, so the trim keeps what is looked at.
    public func image(named name: String) -> CGImage? {
        let url = folder.appending(path: name)
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
            let image = CGImageSourceCreateImageAtIndex(source, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary)
        else { return nil }
        try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: url.path)
        return image
    }

    public func write(_ jpeg: Data, named name: String) {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? jpeg.write(to: folder.appending(path: name), options: .atomic)
    }

    public func files() -> [DiskFile] {
        let keys: [URLResourceKey] = [.contentModificationDateKey, .fileSizeKey]
        let urls = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: keys)) ?? []
        return urls.compactMap { url in
            guard let values = try? url.resourceValues(forKeys: Set(keys)), let size = values.fileSize else { return nil }
            return DiskFile(name: url.lastPathComponent, modified: values.contentModificationDate ?? .distantPast, size: size)
        }
    }

    public func remove(named name: String) {
        try? FileManager.default.removeItem(at: folder.appending(path: name))
    }
}
