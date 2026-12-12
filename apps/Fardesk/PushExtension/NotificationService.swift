import FardeskModels
import UserNotifications

/// Opens the end-to-end encrypted pushes that come through the relay. The relay can only send the generic text
/// ("A session needs you"); the real title and text are sealed inside the push, and only the key this phone made for the
/// computer opens them. A push that does not open (no key, wrong key, changed on its way) keeps the generic text.
final class NotificationService: UNNotificationServiceExtension {
    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        let content = (request.content.mutableCopy() as? UNMutableNotificationContent) ?? UNMutableNotificationContent()
        // The outer part of a push is anybody's: a "command" in it is never taken over. Only what the seal carries counts (SEC-08).
        var outer = request.content.userInfo
        outer.removeValue(forKey: WipeGate.commandKey)
        content.userInfo = outer
        // A sealed push older than 24 hours, or older than the newest one shown for that registration, keeps the generic text (SEC-12).
        if let opened = RelayKeyVault.shared().content(forUserInfo: request.content.userInfo, seen: RelayFreshness()) {
            content.title = opened.title
            content.body = opened.body
            content.threadIdentifier = opened.threadId
            content.categoryIdentifier = opened.category
            // What the app needs when the push is tapped or answered (session, request, kind), as in a direct push.
            content.userInfo = content.userInfo.merging(opened.data as [AnyHashable: Any]) { _, opened in opened }
        }
        // With the app lock on and its lock time passed, the banner says only what a locked Fardesk would say.
        // A snapshot that is there but cannot be read counts as locked (`LockSnapshotStore.isLocked(at:)`).
        if let generic = LockSnapshotStore.sharedKeychain()?.redactedNotification(at: Date()) {
            content.title = generic.title
            content.body = generic.body
        }
        contentHandler(content)
    }
}
