import FardeskModels
import Foundation

/// Moves the old Require Face ID switch to the new lock mode, once (PLAN-APP-LOCK.md section 5).
public enum AppLockMigration {
    public static let modeKey = "appLockMode"
    public static let legacyKey = "requireFaceID"

    /// Reads the stored mode; runs the migration first. A mode that was chosen already is never overwritten.
    @discardableResult
    public static func migrate(_ defaults: UserDefaults) -> AppLockMode {
        if defaults.object(forKey: legacyKey) != nil {
            if defaults.string(forKey: modeKey) == nil {
                defaults.set((defaults.bool(forKey: legacyKey) ? AppLockMode.immediately : .off).rawValue, forKey: modeKey)
            }
            defaults.removeObject(forKey: legacyKey)
        }
        return storedMode(defaults)
    }

    /// No stored mode is Off. A stored mode this build does not know (written by a newer app) fails closed: the
    /// strictest known timed mode, never Off.
    public static func storedMode(_ defaults: UserDefaults) -> AppLockMode {
        guard let raw = defaults.string(forKey: modeKey) else { return .off }
        return AppLockMode(rawValue: raw) ?? .immediately
    }

    public static func store(_ mode: AppLockMode, in defaults: UserDefaults) {
        defaults.set(mode.rawValue, forKey: modeKey)
    }
}
