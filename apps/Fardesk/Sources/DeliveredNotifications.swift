import FardeskStore
import Foundation
import UserNotifications

/// Takes the delivered notifications of a resolved request off the screen (#112). What goes is decided by
/// `PushWithdrawal`; this only reads and writes the notification center.
enum DeliveredNotifications {
    /// Removes every delivered notification of `requestID`, except the one named in `keeping` (the withdrawal push itself).
    static func remove(requestID: String, keeping identifier: String? = nil) async {
        let center = UNUserNotificationCenter.current()
        let delivered = await center.deliveredNotifications().map {
            PushWithdrawal.Delivered(identifier: $0.request.identifier, requestID: $0.request.content.userInfo["requestId"] as? String)
        }
        center.removeDeliveredNotifications(withIdentifiers: PushWithdrawal.staleIdentifiers(of: requestID, in: delivered, keeping: identifier))
    }
}
