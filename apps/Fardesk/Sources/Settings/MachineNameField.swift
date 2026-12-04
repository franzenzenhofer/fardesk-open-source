import FardeskModels
import FardeskStore
import SwiftUI

/// The name of a machine as people call it, editable (feature "machine-display-name"). Only the display name changes:
/// the technical name stays the machine's identity for the hub, the pairing and the coordinator, and the footer says so.
/// A name another machine already has is refused by the machine, and its words are shown under the field.
struct MachineNameField: View {
    let machine: MachineState
    @Environment(AppModel.self) private var model
    @State private var draft = ""
    @State private var refusal: String?
    @State private var saving = false
    @FocusState private var focused: Bool

    var body: some View {
        Section {
            LabeledContent("Name") {
                TextField("Name", text: $draft)
                    .multilineTextAlignment(.trailing)
                    .submitLabel(.done)
                    .focused($focused)
                    .disabled(saving)
                    .onSubmit { Task { await save() } }
                    .accessibilityIdentifier("machine-name-field")
            }
            if let refusal {
                Text(refusal).font(.body).foregroundStyle(StateColor.broken).accessibilityIdentifier("machine-name-refusal")
            }
        } footer: {
            SettingsFooter("Technical name: \(machine.endpoint.name). Fardesk and the Coordinator know both names.")
        }
        .onAppear { draft = machine.shownName }
        .onChange(of: machine.shownName) { if !focused { draft = machine.shownName } }
        .onChange(of: draft) { refusal = nil }
        .onChange(of: focused) { _, isFocused in
            if !isFocused { Task { await save() } }
        }
    }

    /// What the machine is asked to store: nothing for the technical name itself, nil to clear.
    private var wanted: String? {
        let cleaned = MachineDisplayName.clean(draft)
        return cleaned == machine.endpoint.name ? nil : cleaned
    }

    private func save() async {
        guard !saving else { return }
        if wanted == machine.machine?.displayName {
            draft = machine.shownName
            return
        }
        saving = true
        defer { saving = false }
        refusal = await model.renameMachine(machine.id, to: draft)
        if refusal == nil { draft = machine.shownName }
    }
}
