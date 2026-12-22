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
        // Noted before the call: the new chat may be listed before the computer answers it.
        answeredProcesses[ref] = session(ref)?.pid
        do {
            try await service(forMachine: ref.machineID).answerScreenDialog(sessionID: ref.sessionID, ScreenDialogAnswerRequest(id: dialogID, digit: digit))
            return nil
        } catch {
            answeredProcesses[ref] = nil
            return ErrorText.detail(error)
        }
    }

    /// Claude Code asks whether to trust a folder before the chat exists, so the computer lists that wait under an id of
    /// its own. Once it is answered, the same process runs the real chat: the screen that shows the wait follows it.
    func followAnsweredChats(on machineID: UUID) {
        let answered = answeredProcesses.filter { $0.key.machineID == machineID }
        guard !answered.isEmpty, let sessions = try? state.machine(id: machineID).sessions else { return }
        for (ref, pid) in answered where !sessions.contains(where: { $0.id == ref.sessionID }) {
            guard let next = sessions.first(where: { $0.pid == pid }) else { continue }
            answeredProcesses[ref] = nil
            continuedChats[ref] = SessionRef(machineID: machineID, sessionID: next.id)
        }
    }
}
