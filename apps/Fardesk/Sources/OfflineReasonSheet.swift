import FardeskStore
import SwiftUI

/// Why a machine is not fully online, in plain words (STATES.md M2-M7): the sentence, and "Pair again" as a button
/// when a refused token is the cause (M6). Shown inline under the machine's header, and in the hub's reason sheet.
struct OfflineReasonLine: View {
    let reason: OfflineReason
    /// The machine's id, when known from the call site (the hub's id in the hub's reason sheet).
    var machineID: UUID?
    @State private var showsPairing = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(reason.text).font(.subheadline).foregroundStyle(.primary)
            if let machineID {
                RepairButton(target: .machine(machineID), look: .inline)
            }
            if reason.offersPairAgain {
                Button("Pair again") { showsPairing = true }
                    .buttonStyle(.fardeskPrimary)
                    .disabledInDemo(.addMachine)
                    .accessibilityIdentifier("offline-reason-pair-again")
            }
        }
        .textCase(nil)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("offline-reason-\(reason.machineName)")
        .sheet(isPresented: $showsPairing) { PairingSheet() }
    }
}

/// The same reason in a sheet, for the Coordinator button while the hub is offline (K3), which has no header to sit under.
struct OfflineReasonSheet: View {
    let reason: OfflineReason
    @Environment(AppModel.self) private var model

    var body: some View {
        InfoSheet(title: reason.title, identifier: "offline-reason-sheet") { OfflineReasonLine(reason: reason, machineID: model.hubMachineID) }
    }
}
