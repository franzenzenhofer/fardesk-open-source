import FardeskModels
import Foundation
import Testing
@testable import FardeskStore

struct AppLockMigrationTests {
    private func defaults() -> UserDefaults {
        let name = "applock-\(UUID().uuidString)"
        let suite = UserDefaults(suiteName: name)!
        suite.removePersistentDomain(forName: name)
        return suite
    }

    @Test func oldSwitchOnBecomesImmediately() {
        let store = defaults()
        store.set(true, forKey: AppLockMigration.legacyKey)
        #expect(AppLockMigration.migrate(store) == .immediately)
        #expect(store.object(forKey: AppLockMigration.legacyKey) == nil)
    }

    @Test func oldSwitchOffAndMissingBecomeOff() {
        let off = defaults()
        off.set(false, forKey: AppLockMigration.legacyKey)
        #expect(AppLockMigration.migrate(off) == .off)
        #expect(off.object(forKey: AppLockMigration.legacyKey) == nil)
        #expect(AppLockMigration.migrate(defaults()) == .off)
    }

    @Test func runningTwiceChangesNothing() {
        let store = defaults()
        store.set(true, forKey: AppLockMigration.legacyKey)
        AppLockMigration.migrate(store)
        AppLockMigration.store(.afterFiveMinutes, in: store)
        #expect(AppLockMigration.migrate(store) == .afterFiveMinutes)
    }

    @Test func aChosenModeIsNeverOverwritten() {
        let store = defaults()
        AppLockMigration.store(.afterOneHour, in: store)
        store.set(true, forKey: AppLockMigration.legacyKey)
        #expect(AppLockMigration.migrate(store) == .afterOneHour)
        #expect(store.object(forKey: AppLockMigration.legacyKey) == nil)
    }

    @Test func unknownStoredValueFailsClosedToTheStrictestTimedMode() {
        let store = defaults()
        store.set("nonsense", forKey: AppLockMigration.modeKey)
        #expect(AppLockMigration.storedMode(store) == .immediately)
    }
}
