import FardeskStore
import Foundation
#if os(macOS)
import AppKit
#endif

extension AppLockController {
    /// On the Mac "leaving" is the app losing focus or being hidden, the screens going to sleep, or the user session
    /// switching away (PLAN-APP-LOCK.md decision 4). On iOS the scene phase says it, so nothing is observed there.
    func startSystemObservers() {
        #if os(macOS)
        let center = NotificationCenter.default
        let workspace = NSWorkspace.shared.notificationCenter
        observe(center, NSApplication.didResignActiveNotification, .background)
        observe(center, NSApplication.didHideNotification, .background)
        observe(center, NSApplication.didBecomeActiveNotification, .active)
        observe(center, NSApplication.didUnhideNotification, .active)
        observe(workspace, NSWorkspace.screensDidSleepNotification, .background)
        observe(workspace, NSWorkspace.sessionDidResignActiveNotification, .background)
        observe(workspace, NSWorkspace.willSleepNotification, .background)
        observe(workspace, NSWorkspace.screensDidWakeNotification, .active)
        observe(workspace, NSWorkspace.sessionDidBecomeActiveNotification, .active)
        #endif
    }

    #if os(macOS)
    private func observe(_ center: NotificationCenter, _ name: Notification.Name, _ phase: LockPhase) {
        let token = center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.macPhaseChanged(to: phase) }
        }
        systemObservers.keep(token, of: center)
    }

    /// A wake or an unhide while another app is in front is not a return to Fardesk.
    private func macPhaseChanged(to phase: LockPhase) {
        if phase == .active, !NSApp.isActive { return }
        phaseChanged(to: phase)
    }
    #endif
}

/// The system observers of one controller: they are removed when it goes, so no observer outlives its controller.
final class SystemObservers {
    private var tokens: [(center: NotificationCenter, token: any NSObjectProtocol)] = []

    func keep(_ token: any NSObjectProtocol, of center: NotificationCenter) {
        tokens.append((center, token))
    }

    deinit {
        for (center, token) in tokens { center.removeObserver(token) }
    }
}
