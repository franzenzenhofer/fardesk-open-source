#if os(iOS)
import FardeskModels
import FardeskStore
import UserNotifications

/// The notification categories the daemon names in `aps.category`.
enum PushCategories {
    /// With a lock on, Allow and Reply open Fardesk (`.foreground`): the app asks for the unlock and then runs the
    /// held action once. Deny never opens it, it is the safe direction. Registered again whenever the mode changes.
    static func categories(for mode: AppLockMode) -> Set<UNNotificationCategory> {
        let options: UNNotificationActionOptions = mode.isOn ? [.authenticationRequired, .foreground] : [.authenticationRequired]
        return [
            category("PERMISSION", [
                UNNotificationAction(identifier: PushAction.allowIdentifier, title: "Allow", options: options),
                UNNotificationAction(identifier: PushAction.denyIdentifier, title: "Deny", options: [.destructive]),
            ]),
            category("QUESTION", [replyAction(options)]),
            category("DONE", [
                replyAction(options),
                UNNotificationAction(identifier: PushAction.openIdentifier, title: "Open", options: [.foreground]),
            ]),
            category("ENDED", []),
            category("TERMINAL", []),
        ]
    }

    private static func category(_ identifier: String, _ actions: [UNNotificationAction]) -> UNNotificationCategory {
        UNNotificationCategory(identifier: identifier, actions: actions, intentIdentifiers: [])
    }

    private static func replyAction(_ options: UNNotificationActionOptions) -> UNNotificationAction {
        UNTextInputNotificationAction(
            identifier: PushAction.replyIdentifier,
            title: "Reply",
            options: options,
            textInputButtonTitle: "Send",
            textInputPlaceholder: "Reply"
        )
    }
}
#endif
