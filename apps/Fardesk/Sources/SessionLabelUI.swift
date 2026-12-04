import FardeskModels
import FardeskStore
import SwiftUI

/// "Generate name" under the Name field: the machine writes a "project: current task" name and the field shows it. It
/// sends one name request and nothing else (#224). A spinner while the model call runs (a few seconds); a failure is
/// told by the usual notice.
struct GenerateNameButton: View {
    @Environment(AppModel.self) private var model
    let ref: SessionRef
    @Binding var draft: String
    @State private var working = false

    var body: some View {
        Button {
            working = true
            Task {
                if let name = await model.generateName(ref) { draft = name }
                working = false
            }
        } label: {
            // The coordinator's own symbol, never sparkles (owner, 2026-11-24), with the words that say what it does: one
            // symbol alone read as "Ask Coordinator" (#224). A row of its own, so it fits at 320 pt.
            SpinnerBeside(isBusy: working, size: .small, spacing: 8, edge: .trailing) {
                Label(GenerateNameWords.title, systemImage: CoordinatorPresentation.symbol)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(.rect)
        }
        .buttonStyle(.borderless)
        .disabled(working)
        .accessibilityIdentifier("generate-name-button")
    }
}

/// The words of the Generate button (#224).
enum GenerateNameWords {
    static let title = "Generate name"
}

/// The Name, Colour and Pinned sections of the Session info sheet, each its own section, edited in place (an alert cannot show over
/// a sheet). The colour is one compact row that opens the full picker.
struct SessionLabelEditor: View {
    @Environment(AppModel.self) private var model
    let ref: SessionRef
    let session: SessionSummary
    @State private var draft = ""
    @FocusState private var nameFocused: Bool

    var body: some View {
        Section {
            TextField("Name", text: $draft, prompt: Text(session.title))
                .focused($nameFocused)
                .submitLabel(.done)
                .onSubmit(saveName)
                .onChange(of: nameFocused) { _, focused in if !focused { saveName() } }
                .accessibilityIdentifier("label-name-field")
            if model.canGenerateName(on: ref.machineID), session.can(.name) {
                GenerateNameButton(ref: ref, draft: $draft)
            }
        } header: {
            Text("Name")
        } footer: {
            Text("Your own name for this chat, shown instead of its title.")
        }
        .onAppear { draft = session.label.name ?? "" }
        Section {
            CompactColourRow(ref: ref, session: session)
        }
        ChatImageEditor(ref: ref, session: session)
        Section {
            Toggle("Pinned", isOn: Binding(get: { session.label.pinned }, set: { apply(.pin($0)) }))
        } footer: {
            Text("Pinned chats stay at the top of their computer.")
        }
    }

    private func saveName() {
        let name = SessionLabelName.normalised(draft, title: session.title)
        guard name != session.label.name else { return }
        apply(.rename(name))
    }

    private func apply(_ request: LabelRequest) {
        Task { await model.label(request, ref) }
    }
}
