import Foundation

/// The tests write to the REAL keychain (a uniquely named service each, emptied afterwards). A run inside a sandbox that
/// hides the keychain folder (an agent's folder jail, 2026-12-21) has no default keychain: then the first keychain call
/// opens the system's "Keychain Not Found" dialog on the owner's screen, whose "Reset To Defaults" would replace the
/// login keychain. Every test that touches the keychain checks this first and fails with words instead.
public enum TestKeychain {
    public struct Unreachable: Error, CustomStringConvertible {
        public let folder: String
        public var description: String {
            "the keychain folder \(folder) cannot be read (a sandbox hides it): keychain tests must run outside it, "
                + "or the system opens a 'Keychain Not Found' dialog"
        }
    }

    /// Throws when the user's keychain folder holds no readable keychain; never calls the keychain itself.
    public static func requireReachable(home: URL = accountHome()) throws {
        let folder = home.appending(path: "Library/Keychains", directoryHint: .isDirectory).path
        let names = (try? FileManager.default.contentsOfDirectory(atPath: folder)) ?? []
        let readable = names.filter { $0.hasSuffix(".keychain-db") || $0.hasSuffix(".keychain") }
            .contains { FileManager.default.isReadableFile(atPath: "\(folder)/\($0)") }
        guard readable else { throw Unreachable(folder: folder) }
    }

    /// The account's own home, not $HOME: a sandbox may point HOME elsewhere while the keychain stays in the real one.
    public static func accountHome() -> URL {
        guard let entry = getpwuid(getuid()), let dir = entry.pointee.pw_dir else { return FileManager.default.homeDirectoryForCurrentUser }
        return URL(filePath: String(cString: dir), directoryHint: .isDirectory)
    }
}
