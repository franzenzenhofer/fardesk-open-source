import Foundation

/// What the QR scanner says when the camera itself failed (#344). A camera that did not start or could not take the
/// photo is not a photo without a code (`TailscaleRequirement.noCodeInPhoto`): aiming better would not help.
public enum ScannerNote {
    /// The live scanner did not start: another app holds the camera, or it is restricted.
    public static func cameraDidNotStart(_ detail: String) -> String {
        "The camera did not start: \(sentence(detail)) Close other apps that use the camera, then open this screen again."
    }

    /// The camera button's photo could not be taken.
    public static func photoFailed(_ detail: String) -> String {
        "The camera could not take the photo: \(sentence(detail)) Try again."
    }

    /// The system's words end with a full stop, so the next sentence does not run into them.
    private static func sentence(_ detail: String) -> String {
        let text = detail.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.hasSuffix(".") || text.hasSuffix("!") || text.hasSuffix("?") ? text : text + "."
    }
}
