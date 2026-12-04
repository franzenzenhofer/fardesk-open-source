import FardeskModels
import Foundation

/// A dialog no request describes, read from the chat's terminal (feature "screen-dialogs", #255). Its words go to the
/// card only: these calls record no event, write no notice, no log and no report, and keep nothing.
extension AppModel {
    /// The computer reads such dialogs from the screen.
    public func readsScreenDialogs(on machineID: UUID) -> Bool {
        (try? state.machine(id: machineID))?.machine?.supports(.screenDialogs) == true
    }

    /// What the computer reads on the chat's screen now; nil when it does not answer (the card stays as it is).
    public func screenDialog(_ ref: SessionRef) async -> ScreenDialogResult? {
        guard readsScreenDialogs(on: ref.machineID) else { return nil }
        return try? await service(forMachine: ref.machineID).screenDialog(sessionID: ref.sessionID)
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
