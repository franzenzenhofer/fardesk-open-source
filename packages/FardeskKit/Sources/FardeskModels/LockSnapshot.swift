import Foundation

/// The generic words shown instead of real content once the lock time has passed (notifications, widget).
public enum LockRedaction {
    public static let notificationTitle = "Fardesk"
    public static let notificationBody = "A session needs you."
    public static let activityStatusWaiting = "Needs you"
    public static let activityStatusWorking = "Working"

    public static func widgetText(count: Int) -> String { "\(count) waiting" }
}

/// What the lock looks like from outside the app, as JSON in the App Group container: the mode, and the wall-clock moment
/// the app left the foreground (nil while it is open). The notification extension and the widgets, which cannot ask the
/// app, decide from this whether the app would be locked by now. Wall-clock time is right here: only the app itself,
/// which counts on a monotonic clock, decides the real lock; this file only decides what text is safe to show.
public struct LockSnapshot: SharedSnapshot, Equatable, Sendable {
    public let mode: AppLockMode
    public let leftAt: Date?

    public init(mode: AppLockMode, leftAt: Date?) {
        self.mode = mode
        self.leftAt = leftAt
    }

    /// The moment the app counts as locked, nil when it cannot be locked right now (Off, Only for actions, or open).
    public func lockTime() -> Date? {
        guard let leftAt, let seconds = mode.timeoutSeconds else { return nil }
        return leftAt.addingTimeInterval(seconds)
    }

    /// True when text from a session must not be shown at `date`.
    public func isLocked(at date: Date) -> Bool {
        guard let lockTime = lockTime() else { return false }
        return date >= lockTime
    }

    /// The generic notification text, or nil when the real text may show.
    public func redactedNotification(at date: Date) -> (title: String, body: String)? {
        isLocked(at: date) ? (LockRedaction.notificationTitle, LockRedaction.notificationBody) : nil
    }
}

/// Reads and writes the lock snapshot the app shares with its widgets and its notification extension: a file in the App
/// Group (the widgets) or an item in the shared keychain (the notification extension, which needs no App Group then).
public struct LockSnapshotStore: Sendable {
    public static let appGroupInfoKey = "FardeskAppGroup"
    static let fileName = "lock-snapshot.json"
    static let keychainService = "fardesk.lock-snapshot"

    private enum Place: Sendable {
        case file(URL)
        case keychain(SharedKeychainItem)
    }

    private let place: Place

    public init(directory: URL) {
        place = .file(directory.appending(path: Self.fileName))
    }

    public init(keychain: SharedKeychainItem) {
        place = .keychain(keychain)
    }

    /// The store in the App Group the Info.plist of the running target names; nil when the target has none or is not entitled.
    public static var appGroup: LockSnapshotStore? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: appGroupInfoKey) as? String, !group.isEmpty else { return nil }
        return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
            .map { LockSnapshotStore(directory: $0) }
    }

    /// The store in the keychain group the running target shares (`FardeskKeychainGroup`), the one the iOS notification
    /// extension reads. Nil on the Mac: no Mac target reads it, and the Mac's file keychain answers a read of an item
    /// another build wrote (a rebuild, another signature) only after an access dialog, which hung the app at launch,
    /// before its first window, because the lock state is published while the app starts.
    public static func sharedKeychain(bundle: Bundle = .main) -> LockSnapshotStore? {
        #if os(iOS)
        LockSnapshotStore(keychain: SharedKeychainItem(
            service: keychainService, account: "snapshot", accessGroup: SharedKeychainItem.groupOfRunningTarget(bundle: bundle)
        ))
        #else
        nil
        #endif
    }

    public func read() -> LockSnapshot? {
        let data: Data? = switch place {
        case .file(let url): try? Data(contentsOf: url)
        case .keychain(let item): item.read()
        }
        return data.flatMap { try? LockSnapshot.decode($0) }
    }

    /// Writes the snapshot unless the store already holds it. True when it changed.
    @discardableResult
    public func save(_ snapshot: LockSnapshot) throws -> Bool {
        if read() == snapshot { return false }
        let data = try snapshot.encoded()
        switch place {
        case .file(let url): try data.write(to: url, options: .atomic)
        case .keychain(let item): try item.write(data)
        }
        return true
    }
}
