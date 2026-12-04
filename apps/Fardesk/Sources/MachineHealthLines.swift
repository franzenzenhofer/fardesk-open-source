import FardeskModels
import FardeskStore
import SwiftUI

/// What the machine itself found wrong, one plain line per problem under its name; missing hooks can be repaired here.
struct MachineHealthLines: View {
    @Environment(AppModel.self) private var model
    let machine: MachineState

    var body: some View {
        if let shown = MachineHealthPresentation(machine.machine?.health) {
            VStack(alignment: .leading, spacing: 4) {
                if let line = shown.hooksLine {
                    Text(line).font(.subheadline).foregroundStyle(.primary)
                    if shown.offersRepair { repairButton }
                }
                if let line = shown.unreadableLine {
                    Text(line).font(.subheadline).foregroundStyle(.primary)
                }
            }
            .textCase(nil)
            .accessibilityIdentifier("machine-health-\(machine.endpoint.name)")
        }
    }

    private var repairButton: some View {
        let isRepairing = model.repairingHooks.contains(machine.id)
        return Button { Task { await model.repairHooks(on: machine.id) } } label: {
            Text(isRepairing ? "Repairing..." : "Repair").font(.body.weight(.semibold))
        }
        .buttonStyle(.fardeskPrimary)
        .disabled(isRepairing)
        .disabledInDemo(.machineUpdate)
        .accessibilityIdentifier("machine-repair-hooks")
    }
}
