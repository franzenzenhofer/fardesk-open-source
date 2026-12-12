import FardeskClient
import Foundation

extension AppModel {
    static let signedOutText = "This device was signed out. Log in again."

    /// A revoked token or a device that moved to another Tailscale node signs this device out: everything is wiped and
    /// the login screen says why. True when it did, so the caller stops there.
    func wipeIfSignedOut(_ error: any Error) -> Bool {
        if error.isTokenRevoked {
            wipeEverything(reason: Self.signedOutText)
            return true
        }
        if error.isDeviceMoved {
            wipeEverything(reason: error.deviceMovedMessage)
            return true
        }
        return false
    }
}
