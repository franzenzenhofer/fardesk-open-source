import FardeskStore
import SwiftUI

/// Long press on a machine's header in the list: the same order list as Settings > Order in list, as a sheet.
struct MachineOrderSheet: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            MachineOrderList()
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                }
        }
        .accessibilityIdentifier("machine-order-sheet")
    }
}

/// The machines with drag handles, always in edit mode: the order here is the order of the list page.
struct MachineOrderList: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        List {
            Section {
                ForEach(model.state.machines) { machine in
                    Text(machine.shownName).font(.body)
                }
                .onMove { model.moveMachines(from: $0, to: $1) }
            } footer: {
                SettingsFooter("Drag the handle to reorder. The top machine comes first in the list.")
            }
        }
        #if os(iOS)
        .environment(\.editMode, .constant(.active))
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .navigationTitle("Order in list")
        .disabledInDemo(.machineOrder)
        .accessibilityIdentifier("machine-order-list")
    }
}
