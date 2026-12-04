import FardeskStore
import SwiftUI

/// The state of Ghostty control on a Mac (#157): what is missing, where to allow it, and a button that checks again.
struct GhosttyControlSection: View {
    @Environment(AppModel.self) private var model
    let machineID: UUID
    let presentation: GhosttyControlPresentation
    @State private var isChecking = false
    @State private var failure: String?

    var body: some View {
        Section {
            Text(presentation.title).font(.headline).foregroundStyle(StateColor.needsYou)
            Text(presentation.detail).font(.body)
            Button(isChecking ? "Checking..." : "Check again", systemImage: "arrow.clockwise") {
                isChecking = true
                Task {
                    failure = await model.checkGhostty(machineID)
                    isChecking = false
                }
            }
            .disabled(isChecking)
            .accessibilityIdentifier("settings-ghostty-check-again")
        } footer: {
            if let failure { SettingsFooter(failure) }
        }
    }
}
