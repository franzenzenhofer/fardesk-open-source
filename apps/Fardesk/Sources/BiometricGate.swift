import FardeskStore
import Foundation

/// The one call every action screen makes before it changes something. The rules (which mode asks for which action, the
/// 30 second reuse) are in `ActionGate`, the single path to `LAContext` is `AppLockController`. The demo changes nothing
/// real, so it never asks.
enum BiometricGate {
    @MainActor
    static func confirm(_ action: LockedAction) async -> Bool {
        let services = AppServices.shared
        if services.demo.running != nil { return true }
        return await services.lock.confirm(action)
    }

    /// True when `confirm` would open the system prompt now.
    @MainActor
    static func willAsk(_ action: LockedAction) -> Bool {
        let services = AppServices.shared
        return services.demo.running == nil && services.lock.willAsk(action)
    }

    /// Confirms, then calls: the one "gate, then do it" every action screen uses. False when the unlock was refused.
    @MainActor
    @discardableResult
    static func run(_ action: LockedAction, _ call: @MainActor () async -> Void) async -> Bool {
        guard await confirm(action) else { return false }
        await call()
        return true
    }
}
