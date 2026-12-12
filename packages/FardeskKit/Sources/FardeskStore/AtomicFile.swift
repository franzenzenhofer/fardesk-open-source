import Foundation
import Synchronization

public enum AtomicFileError: Error, Equatable, Sendable, LocalizedError {
    case replaceFailed(path: String, errno: Int32)

    public var errorDescription: String? {
        switch self {
        case .replaceFailed(let path, let code):
            "Could not write \(path): \(String(cString: strerror(code)))"
        }
    }
}

/// Writes a private (mode 0600) file by writing a temporary sibling and renaming it over the target.
enum AtomicFile {
    private static let fileMode: Int = 0o600
    /// A temporary sibling older than this was left by a write that never finished (the app was killed); a newer one may
    /// belong to a write that runs right now, in this process or in an extension.
    static let leftoverAge: TimeInterval = 10 * 60
    /// The folders already cleaned in this run: once per folder, at its first write, is when its store opens.
    private static let cleaned = Mutex<Set<String>>([])

    static func write(_ data: Data, to url: URL) throws {
        let manager = FileManager.default
        let directory = url.deletingLastPathComponent()
        try manager.createDirectory(at: directory, withIntermediateDirectories: true)
        removeLeftovers(in: directory)
        let temporary = directory.appending(path: ".\(url.lastPathComponent).\(UUID().uuidString).tmp")
        _ = manager.createFile(atPath: temporary.path, contents: nil, attributes: [.posixPermissions: fileMode])
        do {
            let handle = try FileHandle(forWritingTo: temporary)
            try handle.write(contentsOf: data)
            try handle.close()
            guard rename(temporary.path, url.path) == 0 else {
                throw AtomicFileError.replaceFailed(path: url.path, errno: errno)
            }
        } catch {
            // Whatever failed (disk full, a closed handle, the rename), the half-written sibling does not stay behind.
            try? manager.removeItem(at: temporary)
            throw error
        }
    }

    /// Removes the temporary siblings a killed write left in `directory`, the first time this run writes there. Nothing
    /// else ever sees them (the stores list only their own names), so without this they would stay for good.
    /// Best effort on purpose: a leftover that cannot be listed or removed now is tried again at the next start, and the
    /// write the caller asked for must not fail because of it.
    private static func removeLeftovers(in directory: URL) {
        guard cleaned.withLock({ $0.insert(directory.path).inserted }) else { return }
        let manager = FileManager.default
        let names = (try? manager.contentsOfDirectory(atPath: directory.path)) ?? []
        let cutoff = Date(timeIntervalSinceNow: -leftoverAge)
        for name in names where name.hasPrefix(".") && name.hasSuffix(".tmp") {
            let file = directory.appending(path: name)
            guard let changed = (try? manager.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date, changed < cutoff else { continue }
            try? manager.removeItem(at: file)
        }
    }
}
