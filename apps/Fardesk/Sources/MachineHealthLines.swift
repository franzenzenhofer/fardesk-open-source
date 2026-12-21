import FardeskModels
import FardeskStore
import SwiftUI

/// What the machine itself found wrong, one plain line per problem under its name, and one Fix it for all of it (#558):
/// the repair installs missing hooks itself, checks again, and hands what is left to a helper on that machine.
struct MachineHealthLines: View {
    let machine: MachineState

    var body: some View {
        if let shown = MachineHealthPresentation(machine.machine?.health) {
            VStack(alignment: .leading, spacing: 4) {
                if let line = shown.hooksLine {
                    Text(line).font(.subheadline).foregroundStyle(.primary)
                }
                if let line = shown.unreadableLine {
                    Text(line).font(.subheadline).foregroundStyle(.primary)
                }
                if shown.offersRepair {
                    RepairButton(target: .health(machine.id), look: .full)
                }
            }
            .textCase(nil)
            .accessibilityIdentifier("machine-health-\(machine.endpoint.name)")
        }
    }
}
