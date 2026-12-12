import FardeskModels
import Foundation

/// A dialog no request describes, read from the chat's terminal (feature "screen-dialogs", #255). Its words go to the
/// card only: these calls record no event, write no notice, no log and no report, and keep nothing.
extension AppModel {
    /// The computer reads such dialogs from the screen.
    public func readsScreenDialogs(on machineID: UUID) -> Bool {
        machineAnnounces(.screenDialogs, on: machineID)
    }

    /// What the computer reads on the chat's screen now; nil when it does not read screens or the card stopped asking
    /// (the read was cancelled). A read that fails is "no dialog shown" with the reason: the card must not keep offering
    /// the choices of a dialog that may be gone.
    public func screenDialog(_ ref: SessionRef) async -> ScreenDialogResult? {
        guard readsScreenDialogs(on: ref.machineID) else { return nil }
        do {
            return try await service(forMachine: ref.machineID).screenDialog(sessionID: ref.sessionID)
        } catch {
            guard !Task.isCancelled else { return nil }
            return ScreenDialogResult(shown: false, dialog: nil, reason: ErrorText.detail(error))
        }
    }

    /// Types `digit` into the dialog `dialogID` the card showed. Nil when it was typed; else the computer's own words why
    /// not (it no longer shows that dialog, the chat does not wait, the computer does not answer), for the card to say.
    public func answerScreenDialog(_ ref: SessionRef, dialogID: String, digit: String) async -> String? {
        do {
            try await service(forMachine: ref.machineID).answerScreenDialog(sessionID: ref.sessionID, ScreenDialogAnswerRequest(id: dialogID, digit: digit))
            return nil
        } catch {
            return ErrorText.detail(error)
        }
    }
}
