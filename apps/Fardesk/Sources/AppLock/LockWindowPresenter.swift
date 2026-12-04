import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// What the lock screen and the privacy cover show: the cover while the scene is away, else the lock screen.
struct LockWindowRoot: View {
    let lock: AppLockController

    var body: some View {
        if lock.showsCover {
            PrivacyCover()
        } else if lock.isLocked {
            LockScreenView(lock: lock)
        }
    }
}

#if os(iOS)
/// Puts the lock screen and the privacy cover into a window of their own above everything of the app, in the same scene.
/// A SwiftUI overlay sits below sheets, full-screen covers, alerts, confirmation dialogs and menus (they present above it),
/// so only a window over the whole scene hides them all, also in the app-switcher snapshot. Driven by the lock controller.
@MainActor
final class LockWindowPresenter {
    private var window: UIWindow?
    private let lock: AppLockController

    /// Above the alert level: an alert the app raised still sits below the lock.
    private static let level = UIWindow.Level(rawValue: UIWindow.Level.alert.rawValue + 1)

    init(lock: AppLockController) {
        self.lock = lock
    }

    /// Shows or removes the window to match the lock; called by the controller after every change and when the scene appears.
    func sync(shown: Bool) {
        if shown { show() } else { hide() }
    }

    private func show() {
        guard window == nil else { return }
        guard let scene = Self.scene() else { return }
        // The keyboard of a field below must not stay up behind the lock.
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        let host = UIHostingController(rootView: LockWindowRoot(lock: lock))
        host.view.backgroundColor = .systemBackground
        let lockWindow = UIWindow(windowScene: scene)
        lockWindow.windowLevel = Self.level
        lockWindow.rootViewController = host
        lockWindow.makeKeyAndVisible()
        window = lockWindow
    }

    private func hide() {
        guard let lockWindow = window else { return }
        let scene = lockWindow.windowScene
        lockWindow.isHidden = true
        window = nil
        scene?.windows.first { $0.windowLevel == .normal }?.makeKey()
    }

    private static func scene() -> UIWindowScene? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.first { $0.activationState == .foregroundActive }
            ?? scenes.first { $0.activationState == .foregroundInactive }
            ?? scenes.first { $0.activationState != .unattached }
    }
}
#else
/// The Mac has one window per scene and sheets are children of it: when the lock engages every open sheet is closed (the
/// overlay of `AppLockHost` covers the rest), and the coordinator forgets the screens it had open.
@MainActor
enum LockSheets {
    static func closeAll() {
        AppServices.shared.coordinator.reset()
        for window in NSApp.windows {
            for sheet in window.sheets { window.endSheet(sheet) }
        }
    }
}
#endif
