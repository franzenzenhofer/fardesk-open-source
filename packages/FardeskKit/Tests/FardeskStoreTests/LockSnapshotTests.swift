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
