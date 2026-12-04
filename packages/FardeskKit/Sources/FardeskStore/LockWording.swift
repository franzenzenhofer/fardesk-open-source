import FardeskModels
import Foundation

/// Every string of the app lock in one place (PLAN-APP-LOCK.md section 4). The word "passcode" appears only as
/// "your iPhone passcode": Fardesk has no code of its own.
public enum LockWording {
    public static let settingTitle = "Lock Fardesk"
    public static let lockNowTitle = "Lock now"
    public static let lockedTitle = "Fardesk is locked"
    public static let unlockButton = "Unlock"
    public static let unlockReason = "Unlock Fardesk."
    public static let turnOffButton = "Turn off Fardesk lock"
    public static let noPasscodeUnlock = "Set an iPhone passcode in Settings to unlock Fardesk."
    public static let noPasscodeSetting = "Set an iPhone passcode in Settings to lock Fardesk."
    public static let firstPairingBody = "Fardesk can control your computers. Lock it so only you can open it."
    public static let turnOn = "Turn On"
    public static let notNow = "Not Now"
    public static let timerNote = "The time counts from when you leave Fardesk or lock your phone, not from when you unlock it."
    public static let systemLockNote = "iOS can also lock any app: touch and hold the Fardesk icon and choose Require Face ID. It hides notification text too."
    public static let faceIDUsage = "Unlock Fardesk and confirm actions on your computers."

    /// The way the device unlocks, as people say it; nil without biometry.
    public static func methodName(_ biometry: BiometryKind) -> String? {
        switch biometry {
        case .faceID: "Face ID"
        case .touchID: "Touch ID"
        case .opticID: "Optic ID"
        case .none: nil
        }
    }

    /// The first footer paragraph; never names a method the device lacks.
    public static func footer(for biometry: BiometryKind, onMac: Bool) -> String {
        if onMac { return "Unlocks with Touch ID, your Apple Watch or your Mac password." }
        guard let method = methodName(biometry) else { return "Unlocks with your iPhone passcode." }
        return "Unlocks with \(method). Your iPhone passcode also works."
    }

    /// The whole footer under the picker for the mode that is chosen.
    public static func fullFooter(for biometry: BiometryKind, onMac: Bool, mode: AppLockMode) -> String {
        var paragraphs = [footer(for: biometry, onMac: onMac)]
        if mode.locksScreen { paragraphs.append(timerNote) }
        if !onMac { paragraphs.append(systemLockNote) }
        return paragraphs.joined(separator: "\n\n")
    }

    public static func firstPairingTitle(for biometry: BiometryKind) -> String {
        "Lock Fardesk with \(methodName(biometry) ?? "your iPhone passcode")?"
    }
}
