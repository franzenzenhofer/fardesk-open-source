import FardeskModels
import FardeskStore
import SwiftUI

/// Pairings that failed on this device and have not reached a machine yet: step and error code only, as plain text
/// to share. They are delivered by themselves with the first successful connection. One view for Settings > Data
/// and for the "Problems pairing?" link on the pairing screen (a phone that never paired cannot reach Settings).
struct PairingProblemsSection: View {
    let problems: [TelemetryReport]
    @State private var copied = false

    var body: some View {
        Section {
            if problems.isEmpty {
                Text("No pairing problems waiting.").font(.body).foregroundStyle(.secondary)
            } else {
                let text = PairingProblem.text(problems)
                Text(text).font(.body).textSelection(.enabled).accessibilityIdentifier("settings-pairing-problems")
                ShareLink("Share", item: text).foregroundStyle(.primary)
                Button(copied ? "Copied" : "Copy", systemImage: "doc.on.doc") {
                    Clipboard.copy(text)
                    copied = true
                }
                .foregroundStyle(.primary)
                .accessibilityIdentifier("settings-copy-pairing-problems")
            }
        } header: {
            Text("Pairing problems")
        } footer: {
            SettingsFooter("If pairing fails, Fardesk saves the step and the error code. It never saves the link, the code or an address. It goes to your machines once a connection works.")
        }
    }
}

/// The report as a sheet of its own, opened from the pairing screen before anything is paired.
struct PairingProblemsSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List { PairingProblemsSection(problems: model.pairingProblems) }
                .settingsTitle("Problems pairing?")
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .accessibilityIdentifier("pairing-problems-sheet")
    }
}

/// The small link under the pairing screen that opens `PairingProblemsSheet`.
struct PairingProblemsLink: View {
    @State private var showsReport = false

    var body: some View {
        Button("Problems pairing?") { showsReport = true }
            .font(.body)
            .foregroundStyle(.primary)
            .underline()
            .buttonStyle(.plain)
            .accessibilityIdentifier("onboarding-pairing-problems")
            .sheet(isPresented: $showsReport) { PairingProblemsSheet() }
    }
}
