import FardeskModels
import FardeskStore
import SwiftUI

/// SPEC 4.2 "Terminal command" (was "Open in terminal"): the `claude --resume` command for a session, with a Copy button.
struct TerminalCommandSheet: View {
    @Environment(AppModel.self) private var model
    let ref: SessionRef
    @State private var copied = false

    private var session: SessionSummary? {
        try? model.state.machine(id: ref.machineID).sessions.first { $0.id == ref.sessionID }
    }

    var body: some View {
        NavigationStack {
            Form {
                if let session {
                    let presentation = SessionPresentation(session: session, now: Date(), agents: model.agents(on: ref.machineID))
                    if let command = presentation.terminalCommand {
                        Section {
                            Text(command)
                                .font(.body.monospaced())
                                .textSelection(.enabled)
                            Button(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc") {
                                Clipboard.copy(command)
                                copied = true
                            }
                        } footer: {
                            Text("Run it in \(presentation.folderLabel) on \(machineName).")
                        }
                    } else {
                        ContentUnavailableView("No terminal command", systemImage: "terminal", description: Text("This agent has no command that continues a chat in a terminal."))
                    }
                } else {
                    ContentUnavailableView("Chat not found", systemImage: "terminal")
                }
            }
            .formStyle(.grouped)
            .doneSheetBar("Terminal command")
        }
        #if os(macOS)
        .frame(minWidth: 420, minHeight: 240)
        #endif
        .presentationDetents([.medium])
    }

    private var machineName: String {
        (try? model.state.machine(id: ref.machineID).shownName) ?? "the machine"
    }
}
