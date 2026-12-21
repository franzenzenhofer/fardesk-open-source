import Darwin
import Foundation

/// The one place a Swift test writes files (#439): `/tmp/fdr-<pid>`, deleted when the test process exits, and the
/// run folders of test processes that are gone (a killed run) are deleted when the next test process first uses it.
/// Before, a test deleted its folder itself or nobody did: one day of gate runs left 746 folders (5,471 entries) in
/// /tmp and about 40 in the per-user temp folder, which macOS deletes only at the next boot. Foundation's
/// `temporaryDirectory` ignores TMPDIR on macOS, so the gate cannot point the tests elsewhere; they must ask here.
/// Short on purpose: a Unix socket path must stay under 104 bytes, and test daemons put theirs inside.
public enum TestRunFolder {
    static let base = "/tmp"
    static let prefix = "fdr-"
    /// Characters of a UUID that name a folder: unique enough inside one run, short for socket paths.
    static let nameLength = 8

    /// This process's run folder; made, and its cleanup registered, on first use.
    public static let root: URL = start()

    /// A new, empty folder `<prefix><8 characters>` inside the run folder.
    public static func folder(_ prefix: String) throws -> URL {
        let folder = path(prefix)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        return folder
    }

    /// A unique path `<prefix><8 characters><suffix>` inside the run folder, not created: for a file or a folder the
    /// code under test makes itself.
    public static func path(_ prefix: String, suffix: String = "") -> URL {
        root.appending(path: prefix + String(UUID().uuidString.prefix(nameLength)) + suffix)
    }

    private static func start() -> URL {
        removeGoneRuns()
        let root = URL(filePath: "\(base)/\(prefix)\(getpid())", directoryHint: .isDirectory)
        do {
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        } catch {
            fatalError("test support: cannot make the run folder \(root.path): \(error)")
        }
        atexit { removeTemporaryDirectory(TestRunFolder.root) }
        return root
    }

    /// Deletes the run folders of this user's test processes that no longer run.
    static func removeGoneRuns() {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: base)) ?? []
        for name in names where name.hasPrefix(prefix) {
            guard let pid = pid_t(name.dropFirst(prefix.count)), isGone(pid) else { continue }
            let folder = URL(filePath: "\(base)/\(name)", directoryHint: .isDirectory)
            guard isOwnRealFolder(folder) else { continue }
            removeTemporaryDirectory(folder)
        }
    }

    static func isGone(_ pid: pid_t) -> Bool { kill(pid, 0) != 0 && errno == ESRCH }

    static func isOwnRealFolder(_ folder: URL) -> Bool {
        guard let attributes = try? FileManager.default.attributesOfItem(atPath: folder.path) else { return false }
        return attributes[.type] as? FileAttributeType == .typeDirectory
            && (attributes[.ownerAccountID] as? NSNumber)?.uint32Value == getuid()
    }
}
