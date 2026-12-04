import FardeskStore
import SwiftUI

/// Puts the lock screen and the privacy cover over the whole app. The content stays in the tree (its state survives a
/// lock) but is hidden from the eye and from VoiceOver while either screen is up. The demo has nothing real to protect.
struct AppLockHost: ViewModifier {
    let lock: AppLockController
    let demoRunning: Bool
    @Environment(\.scenePhase) private var scenePhase
    @State private var promptedThisLeave = false

    private var locked: Bool { lock.isLocked && !demoRunning }
    private var covered: Bool { lock.showsCover && !demoRunning }

    func body(content: Content) -> some View {
        content
            .accessibilityHidden(locked || covered)
            .overlay { backdrop }
            #if os(iOS)
            .onChange(of: scenePhase) { _, phase in feed(phase) }
            #endif
            .onChange(of: demoRunning) { AppServices.shared.syncLockScreen() }
            .onChange(of: lock.phase) { _, phase in
                if phase == .background { promptedThisLeave = false }
                // also from here, not only from the controller: a lock window left up over an unlocked app would be a blank screen
                AppServices.shared.syncLockScreen()
                promptIfNeeded()
            }
            .onChange(of: lock.isLocked) { _, _ in
                AppServices.shared.syncLockScreen()
                promptIfNeeded()
            }
            .task {
                AppServices.shared.syncLockScreen()
                promptIfNeeded()
            }
    }

    /// iOS: the real lock screen and cover live in a window above the whole scene (`LockWindowPresenter`), so sheets,
    /// alerts and menus cannot sit above them; here only a plain backdrop stays, so the content is never seen in the
    /// frame before that window exists. The Mac has no such window: the overlay is the lock screen and the sheets are
    /// closed when it engages (`LockSheets`).
    @ViewBuilder
    private var backdrop: some View {
        #if os(iOS)
        if locked || covered { PrivacyCover() }
        #else
        if locked { LockScreenView(lock: lock) }
        if covered { PrivacyCover() }
        #endif
    }

    #if os(iOS)
    private func feed(_ phase: ScenePhase) {
        switch phase {
        case .active: lock.phaseChanged(to: .active)
        case .inactive: lock.phaseChanged(to: .inactive)
        case .background: lock.phaseChanged(to: .background)
        @unknown default: break
        }
    }
    #endif

    /// One automatic prompt per return: after a cancel the lock screen waits for its Unlock button.
    private func promptIfNeeded() {
        guard locked, lock.phase == .active, !promptedThisLeave, !lock.isAuthenticating else { return }
        promptedThisLeave = true
        Task { await lock.unlock() }
    }
}

extension View {
    func appLocked(_ lock: AppLockController, demoRunning: Bool) -> some View {
        modifier(AppLockHost(lock: lock, demoRunning: demoRunning))
    }
}
