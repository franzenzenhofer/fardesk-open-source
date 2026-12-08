#if os(iOS)
import FardeskModels
import FardeskStore
import UIKit
import UserNotifications

/// Receives the APNs token, silent pushes and notification actions.
final class PushDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        let mode = AppLockMigration.migrate(.standard)
        UNUserNotificationCenter.current().setNotificationCategories(PushCategories.categories(for: mode))
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
        let hex = token.map { String(format: "%02x", $0) }.joined()
        Task { @MainActor in
            UserDefaults.standard.set(hex, forKey: AppServices.apnsTokenKey)
            await AppServices.shared.registerStoredToken()
        }
    }

    func application(
        _ application: UIApplication,
        didReceiveRemoteNotification userInfo: [AnyHashable: Any]
    ) async -> UIBackgroundFetchResult {
        await Self.record("received silently", type: Self.type(userInfo))
        let info = Self.strings(userInfo)
        let allowed = WipeGate.allows(userInfo: userInfo, vault: RelayKeyVault.shared())
        guard let action = PushAction.parse(actionIdentifier: "", userInfo: info, text: nil, wipeAllowed: allowed), action == .wipe else {
            return .noData
        }
        await MainActor.run { AppServices.shared.model.wipe(fromMachine: info["machine"]) }
        return .newData
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        let userInfo = notification.request.content.userInfo
        await Self.record("received in the app", type: Self.type(userInfo))
        // "Answered" (kind resolved): the request was handled elsewhere. Its own notification goes, and this one is
        // not shown on top of the open app, which already shows the change.
        if let requestID = PushWithdrawal.requestID(resolvedPush: Self.strings(userInfo)) {
            await DeliveredNotifications.remove(requestID: requestID, keeping: notification.request.identifier)
            return []
        }
        // The open app already shows every change live; a banner would only cover the
        // toolbar (Settings, back) and swallow the tap meant for it.
        return [.list, .sound]
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse
    ) async {
        await Self.record("opened", type: Self.type(response.notification.request.content.userInfo))
        let info = Self.strings(response.notification.request.content.userInfo)
        let text = (response as? UNTextInputNotificationResponse)?.userText
        let allowed = WipeGate.allows(userInfo: response.notification.request.content.userInfo, vault: RelayKeyVault.shared())
        guard let action = PushAction.parse(actionIdentifier: response.actionIdentifier, userInfo: info, text: text, wipeAllowed: allowed)
        else { return }
        await Self.perform(action, thread: response.notification.request.content.threadIdentifier, info: info)
    }

    private nonisolated static func type(_ userInfo: [AnyHashable: Any]) -> String {
        userInfo["type"] as? String ?? "unknown type"
    }

    private nonisolated static func record(_ what: String, type: String) async {
        await MainActor.run { AppServices.shared.model.recordEvent("push", "\(what): \(type)") }
    }

    @MainActor
    private static func perform(_ action: PushAction, thread: String, info userInfo: [String: String]) async {
        let services = AppServices.shared
        if services.model.phase != .ready { await services.model.start() }
        await services.lock.runNotificationAction(action) { held in
            // An Allow on a destructive request is not decided here: the chat opens and its card asks. The banner action
            // shows nothing, so a local notification in the same thread says why nothing was allowed.
            let holds = await services.model.holdsForConfirmation(held)
            guard let ref = await services.model.handle(held) else { return }
            if isOpening(held) || holds { services.coordinator.selection = ref }
            if holds { await announceConfirmation(thread: thread, userInfo: userInfo) }
        }
    }

    private static let confirmationText = "This looks destructive. Open Fardesk to confirm."

    @MainActor
    private static func announceConfirmation(thread: String, userInfo: [String: String]) async {
        let content = UNMutableNotificationContent()
        content.title = "Not allowed yet"
        content.body = confirmationText
        content.threadIdentifier = thread
        content.userInfo = userInfo
        content.sound = .default
        let request = UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)
        try? await UNUserNotificationCenter.current().add(request)
    }

    private static func isOpening(_ action: PushAction) -> Bool {
        if case .open = action { return true }
        return false
    }

    private nonisolated static func strings(_ userInfo: [AnyHashable: Any]) -> [String: String] {
        userInfo.reduce(into: [:]) { result, pair in
            if let key = pair.key as? String, let value = pair.value as? String { result[key] = value }
        }
    }
}
#endif
