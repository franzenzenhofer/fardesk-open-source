#if os(iOS)
import FardeskModels
import FardeskStore
import SwiftUI

/// Settings > Notifications: pushes through the Fardesk relay, for computers without a push key of their own (App Store build).
/// Off until the user has read what the relay sees and turns it on. Shown only when this build has a relay and a computer
/// is in relay mode.
struct RelaySection: View {
    @Environment(AppModel.self) private var model
    /// The owner's wish. It goes off at once on a turn-off; the cleanup that follows has its own state (`model.relayCleanup`).
    @AppStorage(AppServices.pushRelayEnabledKey) private var enabled = false
    @State private var showsExplanation = false
    /// What the last turn-on did.
    @State private var report: RelayReport?

    private var pendingCleanup: RelayReport? { model.relayCleanup.flatMap { $0.cleanupPending ? $0 : nil } }

    var body: some View {
        if AppServices.shared.relayURL != nil, !model.relayMachines.isEmpty || enabled || pendingCleanup != nil {
            Section {
                Toggle("Notifications through the Fardesk relay", isOn: toggle)
                    .disabled(model.relayIsWorking)
                    .accessibilityIdentifier("relay-toggle")
                if model.relayIsWorking { Spinner() }
                if let report { RelayReportLines(report: report) }
                if let pendingCleanup {
                    RelayCleanupLines(report: pendingCleanup, working: model.relayIsWorking) {
                        Task { await AppServices.shared.resumeRelayCleanup() }
                    }
                }
            } footer: {
                SettingsFooter("Your computers have no push key. The relay delivers their notifications, sealed so only this phone can read them.")
            }
            .sheet(isPresented: $showsExplanation) {
                RelayExplanationSheet { turnOn() }
            }
            .disabledInDemo(.notificationSettings)
        }
    }

    private var toggle: Binding<Bool> {
        Binding(
            get: { enabled },
            set: { wantsOn in
                if wantsOn { showsExplanation = true } else { turnOff() }
            }
        )
    }

    private func turnOn() {
        enabled = true
        Task {
            let result = await AppServices.shared.syncRelay()
            report = result
            if result.registered.isEmpty { enabled = false }
        }
    }

    /// The wish goes off at once (inside `stopRelay`); what the cleanup leaves shows up as `model.relayCleanup`.
    private func turnOff() {
        enabled = false
        report = nil
        Task { await AppServices.shared.stopRelay() }
    }
}

private struct RelayReportLines: View {
    let report: RelayReport

    var body: some View {
        if !report.registered.isEmpty {
            Text("On for: \(report.registered.joined(separator: ", "))").font(.body)
        }
        ForEach(report.failures, id: \.self) { Text($0).font(.body) }
    }
}

/// A turn-off that could not remove everything yet: what is missing, and Retry. Retry never turns notifications on.
private struct RelayCleanupLines: View {
    let report: RelayReport
    let working: Bool
    let retry: () -> Void

    var body: some View {
        Text("Not everything is removed yet.").font(.body)
        ForEach(report.failures, id: \.self) { Text($0).font(.body) }
        Button("Retry", action: retry)
            .disabled(working)
            .accessibilityIdentifier("relay-cleanup-retry")
    }
}

/// The one screen before the relay is turned on: everything the relay keeps about this phone, for how long, and what it
/// never sees. Each line is what the relay's code stores (the registration, the list per push address, the counters of
/// the limits, the 180 days), as SECURITY.md "Push relay" says it too: a change of the relay changes this text.
private struct RelayExplanationSheet: View {
    @Environment(\.dismiss) private var dismiss
    let turnOn: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("What the relay keeps").font(.headline)
                    Text("The relay passes your computers' notifications to Apple. For each computer it keeps:")
                    VStack(alignment: .leading, spacing: 8) {
                        Text("This phone's push address (a number from Apple), and whether it is for Apple's test or live service.")
                        Text("A fingerprint of the computer's send key, not the key.")
                        Text("When it was turned on.")
                        Text("How many notifications it sent, in all and this hour.")
                        Text("A fingerprint of this phone's internet address, not the address. It is used only to limit sends.")
                    }
                    Text("It also keeps a list of these registrations, at most 8, under a fingerprint of the push address.")
                    Text("How long").font(.headline)
                    Text("A registration is deleted when you turn this off (a removal that fails is tried again), when Apple says the push address no longer works, or after 180 days without use. The list goes 180 days after the last registration. Counts for the limits go at most 25 hours after their last use.")
                    Text("What it never sees").font(.headline)
                    Text("Titles, texts, chat names and folders. Each computer seals them with a key that only it and this phone have. While it passes a notification on, it sees its kind (such as a question) and the chat's id, and keeps neither.")
                    Text("Turning this off removes the registrations at the relay and the keys on this phone. What cannot be removed at once is tried again.")
                    Button("Turn on") {
                        dismiss()
                        turnOn()
                    }
                    .buttonStyle(.fardeskPrimary)
                    .accessibilityIdentifier("relay-turn-on")
                }
                .font(.body)
                .padding()
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .navigationTitle("Fardesk relay")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
        }
        .accessibilityIdentifier("relay-explanation")
    }
}
#endif
