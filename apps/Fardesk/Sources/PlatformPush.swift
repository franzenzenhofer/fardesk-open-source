import FardeskStore
import Foundation
import UserNotifications
#if os(iOS)
import UIKit
#endif

/// Push registration follows the login phase: on after login, off and forgotten after logout.
@MainActor
enum PlatformPush {
    static func phaseChanged(to phase: AppModel.Phase, model: AppModel) {
        #if os(iOS)
        switch phase {
        case .ready: enable(model: model)
        case .loggedOut: disable()
        case .loggingIn, .launching: break
        }
        #endif
    }

    #if os(iOS)
    /// Asks for notifications and registers for pushes. A refusal and a failed ask are both written to the telemetry,
    /// apart, so a phone that gets no pushes says why.
    private static func enable(model: AppModel) {
        #if DEBUG
        // Screenshot runs: the system notification prompt would cover every fresh simulator's first screen.
        if DebugFlags.noPushPrompt { return }
        #endif
        Task {
            let center = UNUserNotificationCenter.current()
            do {
                guard try await center.requestAuthorization(options: [.alert, .sound, .badge]) else {
                    model.recordEvent("push", "notifications not allowed on this device")
                    return
                }
                UIApplication.shared.registerForRemoteNotifications()
            } catch {
                model.recordEvent("push", "asking for notifications failed: \(error.localizedDescription)")
            }
        }
    }

    private static func disable() {
        UIApplication.shared.unregisterForRemoteNotifications()
        UserDefaults.standard.removeObject(forKey: AppServices.apnsTokenKey)
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
    }
    #endif
}
