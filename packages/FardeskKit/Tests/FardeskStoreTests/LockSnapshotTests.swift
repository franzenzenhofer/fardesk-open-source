import FardeskModels
import Foundation
import Testing
@testable import FardeskStore

struct LockSnapshotTests {
    private let left = Date(timeIntervalSince1970: 1_000_000)

    @Test func roundTrip() throws {
        let snapshot = LockSnapshot(mode: .afterFiveMinutes, leftAt: left)
        #expect(try LockSnapshot.decode(snapshot.encoded()) == snapshot)
        let open = LockSnapshot(mode: .afterOneMinute, leftAt: nil)
        #expect(try LockSnapshot.decode(open.encoded()) == open)
    }

    @Test func isLockedForEveryMode() {
        for mode in AppLockMode.allCases {
            let timeout = mode.timeoutSeconds
            let snapshot = LockSnapshot(mode: mode, leftAt: left)
            guard let timeout else {
                #expect(!snapshot.isLocked(at: left.addingTimeInterval(100_000)), "\(mode)")
                #expect(snapshot.lockTime() == nil)
                continue
            }
            #expect(snapshot.isLocked(at: left.addingTimeInterval(timeout)), "\(mode)")
            #expect(snapshot.isLocked(at: left.addingTimeInterval(timeout + 1)))
            if timeout > 0 { #expect(!snapshot.isLocked(at: left.addingTimeInterval(timeout - 1))) }
            #expect(!LockSnapshot(mode: mode, leftAt: nil).isLocked(at: left.addingTimeInterval(1_000_000)))
        }
    }

    @Test func redactionIsGenericAndOnlyAfterTheLockTime() throws {
        let snapshot = LockSnapshot(mode: .afterOneMinute, leftAt: left)
        #expect(snapshot.redactedNotification(at: left.addingTimeInterval(30)) == nil)
        let redacted = try #require(snapshot.redactedNotification(at: left.addingTimeInterval(61)))
        #expect(redacted.title == "Fardesk" && redacted.body == "A session needs you.")
        #expect(LockRedaction.widgetText(count: 2) == "2 waiting")
    }

    @Test func storeSavesOnlyChanges() throws {
        let directory = FileManager.default.temporaryDirectory.appending(path: "lock-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let store = LockSnapshotStore(directory: directory)
        #expect(store.read() == nil)
        let snapshot = LockSnapshot(mode: .immediately, leftAt: left)
        #expect(try store.save(snapshot))
        #expect(try !store.save(snapshot))
        #expect(store.read() == snapshot)
        #expect(try store.save(LockSnapshot(mode: .immediately, leftAt: nil)))
    }

    /// The notification extension reads the snapshot from the shared keychain (it has no App Group): same rules as the file.
    @Test func keychainStoreSavesOnlyChangesAndReadsBack() throws {
        let item = SharedKeychainItem(service: "fardesk.test.lock-\(UUID().uuidString)", account: "snapshot")
        defer { item.remove() }
        let store = LockSnapshotStore(keychain: item)
        #expect(store.read() == nil)
        let snapshot = LockSnapshot(mode: .afterOneMinute, leftAt: left)
        #expect(try store.save(snapshot))
        #expect(try !store.save(snapshot))
        #expect(store.read() == snapshot)
        #expect(try store.save(LockSnapshot(mode: .off, leftAt: nil)))
        #expect(store.read()?.mode == .off)
        #expect(SharedKeychainItem.groupOfRunningTarget() == nil, "a test run names no keychain group")
    }

    /// #333: the widgets and the notification extension ask the store. No snapshot: never locked by the app, so not
    /// locked. A snapshot that is there but cannot be read: locked, the safe side of an unknown lock.
    @Test func anUnreadableSnapshotCountsAsLockedAndAMissingOneAsOpen() throws {
        let item = SharedKeychainItem(service: "fardesk.test.lock-\(UUID().uuidString)", account: "snapshot")
        defer { item.remove() }
        let directory = FileManager.default.temporaryDirectory.appending(path: "lock-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let now = left.addingTimeInterval(10)
        for (store, spoil) in [
            (LockSnapshotStore(keychain: item), { try item.write(Data("not a snapshot".utf8)) }),
            (LockSnapshotStore(directory: directory), { try Data("not a snapshot".utf8).write(to: directory.appending(path: "lock-snapshot.json")) }),
        ] as [(LockSnapshotStore, () throws -> Void)] {
            #expect(!store.isLocked(at: now) && store.redactedNotification(at: now) == nil, "nothing saved: not locked")
            try store.save(LockSnapshot(mode: .immediately, leftAt: nil))
            #expect(!store.isLocked(at: now), "the app is open")
            try store.save(LockSnapshot(mode: .immediately, leftAt: left))
            #expect(store.isLocked(at: now) && store.redactedNotification(at: now) != nil)
            try spoil()
            #expect(store.isLocked(at: now), "an unreadable snapshot hides the text")
            #expect(store.redactedNotification(at: now)?.body == "A session needs you.")
        }
    }

    /// #333: a store that cannot be written is reported and does not stop the others.
    @Test func aFailedSaveIsReportedAndTheOtherStoresStillGetTheSnapshot() throws {
        let root = FileManager.default.temporaryDirectory.appending(path: "lock-\(UUID().uuidString)")
        let good = root.appending(path: "good")
        try FileManager.default.createDirectory(at: good, withIntermediateDirectories: true)
        let missingFolder = LockSnapshotStore(directory: root.appending(path: "not-there"))
        let snapshot = LockSnapshot(mode: .immediately, leftAt: left)
        let saved = LockSnapshotStore.save(snapshot, to: [missingFolder, LockSnapshotStore(directory: good)])
        #expect(saved.failures.count == 1, "the store that could not be written is named")
        #expect(saved.changed && LockSnapshotStore(directory: good).read() == snapshot)
    }

    /// The Mac has no reader of the keychain snapshot, and its file keychain can stop a launch on an access dialog.
    @Test func noSharedKeychainSnapshotOnTheMac() {
        #if os(macOS)
        #expect(LockSnapshotStore.sharedKeychain() == nil)
        #endif
    }

    @Test func noAppGroupInATestRun() {
        #expect(LockSnapshotStore.appGroup == nil)
    }
}
