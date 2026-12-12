import FardeskStore
import SwiftUI

/// The state of Ghostty control on a Mac (#157): what is missing, where to allow it, and a button that checks again.
struct GhosttyControlSection: View {
    @Environment(AppModel.self) private var model
    let machineID: UUID
    let presentation: GhosttyControlPresentation
    @State private var checking = BusyRun()
    @State private var failure: String?

    var body: some View {
        Section {
            Text(presentation.title).font(.headline).foregroundStyle(StateColor.needsYou)
            Text(presentation.detail).font(.body)
            Button(checking.isRunning ? "Checking..." : "Check again", systemImage: "arrow.clockwise") {
                $checking.run { failure = await model.checkGhostty(machineID) }
            }
            .disabled(checking.isRunning)
            .accessibilityIdentifier("settings-ghostty-check-again")
        } footer: {
            if let failure { SettingsFooter(failure) }
        }
    }
}
