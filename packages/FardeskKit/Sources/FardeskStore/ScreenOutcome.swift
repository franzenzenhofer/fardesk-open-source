/// The result of a screen dialog keypress, bound to the session and dialog that produced it (#535). A keypress belongs
/// to exactly one dialog, so its outcome is never shown on a later dialog's card: it is cleared on replacement and on
/// disappearance, and a late completion for a retired dialog is ignored. The words stay inside the existing privacy
/// boundary for terminal contents (they are never written to a notification, log, telemetry or report).
public struct ScreenOutcome: Equatable, Sendable {
    public let sessionID: String
    public let dialogID: String
    public let text: String

    public init(sessionID: String, dialogID: String, text: String) {
        self.sessionID = sessionID
        self.dialogID = dialogID
        self.text = text
    }

    /// What this outcome shows for the dialog `dialogID` read in `sessionID`; nil in every other case. A different
    /// dialog (replacement), a different session, or no dialog at all (disappearance, a nil id) is never shown, so a
    /// late completion for a retired dialog is ignored.
    public func textShown(for dialogID: String?, sessionID: String) -> String? {
        guard let dialogID, dialogID == self.dialogID, sessionID == self.sessionID else { return nil }
        return text
    }
}