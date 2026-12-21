import FardeskStore
import SwiftUI
#if os(iOS)
import UIKit
#endif

/// The one owner of the phone's idle timer (#447): the screen stays on while any `ScreenAwakeReasons` reason is held,
/// so it does not dim and lock while the owner dictates or while the open chat works.
@MainActor
final class ScreenAwake {
    static let shared = ScreenAwake()
    private var reasons = ScreenAwakeReasons()

    func set(_ reason: ScreenAwakeReasons.Reason, held: Bool) {
        reasons.set(reason, held: held)
        #if os(iOS)
        UIApplication.shared.isIdleTimerDisabled = reasons.staysAwake
        #endif
    }
}

private struct KeepsScreenAwake: ViewModifier {
    let reason: ScreenAwakeReasons.Reason
    let when: Bool
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content
            .onChange(of: when && scenePhase == .active, initial: true) { _, held in
                ScreenAwake.shared.set(reason, held: held)
            }
            .onDisappear { ScreenAwake.shared.set(reason, held: false) }
    }
}

extension View {
    /// Keeps the screen on for `reason` while `when` is true, this view is shown and the app is in the foreground.
    func keepsScreenAwake(_ reason: ScreenAwakeReasons.Reason, when: Bool) -> some View {
        modifier(KeepsScreenAwake(reason: reason, when: when))
    }
}
