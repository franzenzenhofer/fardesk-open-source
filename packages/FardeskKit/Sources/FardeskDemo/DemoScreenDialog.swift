import FardeskModels
import Foundation

/// The demo's dialog read from a terminal's screen (#255): the model picker Claude Code shows when /model is typed in the
/// terminal, as the daemon reads it (its contract fixture `ScreenDialogResult/choices`). One demo chat waits at it.
enum DemoScreenDialog {
    static let sessionID = "c5c5c5c5-c5c5-4c5c-85c5-c5c5c5c5c5c5"

    static let dialog = ScreenDialog(
        // The daemon names a dialog by the SHA-256 of its words; any id that names this one dialog serves the demo.
        id: "demo-model-picker",
        text: """
            Select model
            Your pick is the default for new sessions. For other models, use --model.

              1. Default (recommended)  Sonnet 5.5 · Efficient for routine tasks
            ❯ 2. Haiku ✔                Haiku 5.5 · Fastest for quick answers

            s to use this session only · Enter to save · Esc to cancel
            """,
        choices: [
            ScreenChoice(digit: "1", label: "Default (recommended) Sonnet 5.5 · Efficient for routine tasks"),
            ScreenChoice(digit: "2", label: "Haiku ✔ Haiku 5.5 · Fastest for quick answers"),
        ],
        cut: false, readAt: "2026-12-02T09:40:12.000Z")

    static let notWaiting = "the chat does not wait at a dialog in the terminal: tap Fix it to take the chat over and have it asked again here"
}

extension DemoMachineService {
    func screenDialog(sessionID: String) async throws -> ScreenDialogResult {
        let summary = try world.record(sessionID, on: machineKey).summary
        guard sessionID == DemoScreenDialog.sessionID, summary.status == .waiting, summary.waitingFor == .terminal else {
            return ScreenDialogResult(shown: false, dialog: nil, reason: DemoScreenDialog.notWaiting)
        }
        return ScreenDialogResult(shown: true, dialog: DemoScreenDialog.dialog, reason: nil)
    }

    /// Like the daemon: only into the very dialog the card showed, and only a digit it offers; the chat then goes on.
    func answerScreenDialog(sessionID: String, _ request: ScreenDialogAnswerRequest) async throws {
        let shown = try await screenDialog(sessionID: sessionID).dialog
        guard let shown, shown.id == request.id, shown.choices.contains(where: { $0.digit == request.digit }) else {
            throw DemoWorld.conflict("the screen does not show the dialog the phone showed: nothing was typed")
        }
        try world.working(sessionID, on: machineKey)
    }
}
