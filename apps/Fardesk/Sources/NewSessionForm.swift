import FardeskModels
import FardeskSearch
import FardeskStore
import SwiftUI

/// The rows of the New chat sheet, driven only by the draft and the choices it is given (#216): one compact menu row
/// per choice, Agent, Computer, Home, Folder, Mode, always in sight, and Advanced folded. No text to write, except the
/// optional name under Advanced and the folder finder (#214).
struct NewSessionForm: View {
    @Binding var draft: NewSessionDraft
    let rows: NewChatSheetRows
    let machines: [OnlineMachine]
    /// The chosen computer's start folders; its finder when it can list its folders.
    let folders: [RecentFolder]
    let finder: FolderFinder?
    let homes: [String]
    let agents: NewChatAgentChoice
    let models: [String]
    let permissionModes: [PermissionMode]
    /// "Also open on the computer"; shown only where `rows.advanced` has it.
    let openOnComputer: Binding<Bool>
    @State private var showsAdvanced = false

    var body: some View {
        Form {
            Section {
                if rows.rows.contains(.agent) { agentRow }
                if rows.rows.contains(.computer) { computerRow }
                if rows.rows.contains(.home) { homeRow }
                FolderFinderView(draft: $draft, start: folders, finder: finder, machine: computerName)
                if rows.rows.contains(.mode) { modeRow }
            }
            .pickerStyle(.menu)
            Section {
                DisclosureGroup("Advanced", isExpanded: $showsAdvanced) { advanced }
                    .accessibilityIdentifier("new-chat-advanced")
            } footer: {
                if showsAdvanced { Text(NewSessionPresentation.advancedFooter) }
            }
        }
        .formStyle(.grouped)
    }

    /// The agents that can start, then those whose program the computer cannot find: greyed, the reason under the name.
    private var agentRow: some View {
        Picker("Agent", selection: Binding(get: { agents.selected(draft.agentID)?.id ?? "" }, set: { draft.choose(agent: $0) })) {
            ForEach(agents.options, id: \.id) { Text($0.displayName).tag($0.id) }
            ForEach(agents.missing) { agent in
                VStack(alignment: .leading) {
                    Text(agent.name)
                    Text(agent.reason).font(.footnote).foregroundStyle(.secondary)
                }
                .tag(agent.id)
                .selectionDisabled()
                .accessibilityIdentifier("new-chat-agent-missing-\(agent.id)")
            }
        }
        .accessibilityIdentifier("new-chat-agent-picker")
    }

    private var computerName: String { machines.first { $0.id == draft.machineID }?.name ?? "this computer" }

    /// The machines that can start a chat now, by full name.
    private var computerRow: some View {
        Picker("Computer", selection: $draft.machineID) {
            ForEach(machines) { Text($0.name).tag(Optional($0.id)) }
        }
        .accessibilityIdentifier("new-session-machine-picker")
    }

    private var homeRow: some View {
        Picker("Home", selection: Binding(get: { draft.home(among: homes) }, set: { draft.choose(home: $0) })) {
            ForEach(homes, id: \.self) { Text($0).tag(Optional($0)).accessibilityIdentifier("new-session-home-\($0)") }
        }
        .accessibilityIdentifier("new-session-home-picker")
    }

    /// The permission modes the computer and agent offer, by their names (owner: always in sight).
    private var modeRow: some View {
        Picker("Mode", selection: Binding(get: { draft.permissionMode }, set: { draft.choose(mode: $0) })) {
            ForEach(permissionModes, id: \.self) { Text($0.label).tag($0) }
        }
        .accessibilityIdentifier("new-chat-mode-picker")
    }

    /// Model, worktree, open on the computer and the name: what the chosen agent does not take is not shown.
    @ViewBuilder private var advanced: some View {
        if rows.advanced.contains(.model) {
            Picker("Model", selection: $draft.modelName) {
                Text("Default").tag(String?.none)
                ForEach(models, id: \.self) { Text($0).tag(Optional($0)) }
            }
            .pickerStyle(.menu)
        }
        if rows.advanced.contains(.worktree) { Toggle("New worktree", isOn: $draft.usesWorktree) }
        if rows.advanced.contains(.openOnComputer) {
            Toggle("Also open on the computer", isOn: openOnComputer)
                .accessibilityIdentifier("new-session-open-on-computer")
        }
        TextField("Name (optional)", text: $draft.name)
            .accessibilityIdentifier("new-chat-name")
    }
}
