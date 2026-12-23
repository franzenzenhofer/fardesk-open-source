import FardeskModels
import FardeskStore
import SwiftUI

/// Everything known about the Coordinator's chat: the short lines it remembers, each can be deleted, the way to have it
/// forget everything, and the facts of every chat. A tap on its title and "Memory" in its menu open it.
struct CoordinatorInfoSheet: View {
    @Environment(AppModel.self) private var model
    let ref: SessionRef
    let session: SessionSummary
    let machineName: String
    /// nil until its computer answered.
    @State private var notes: [CoordinatorMemory.Note]?
    @State private var asksToForget = false

    var body: some View {
        NavigationStack {
            List {
                memory
                Section {
                    Button(CoordinatorMemoryWords.forgetAll, role: .destructive) { asksToForget = true }
                        .accessibilityIdentifier("coordinator-forget")
                }
                SessionFactsSection(ref: ref, session: session, machineName: machineName)
            }
            .doneSheetBar(CoordinatorPresentation.title)
            .confirmationDialog(CoordinatorMemoryWords.forgetQuestion, isPresented: $asksToForget, titleVisibility: .visible) {
                Button(CoordinatorMemoryWords.forgetAll, role: .destructive) { Task { if await model.forgetCoordinator() { notes = [] } } }
                Button("Cancel", role: .cancel) {}
            }
        }
        .task { notes = await model.coordinatorMemory()?.notes }
    }

    private var memory: some View {
        Section {
            if let notes {
                if notes.isEmpty { Text(CoordinatorMemoryWords.empty).foregroundStyle(.secondary) }
                ForEach(notes) { note in
                    Text(note.text).textSelection(.enabled)
                        .swipeActions { deleteButton(note) }
                        .contextMenu { deleteButton(note) }
                }
            } else {
                Spinner()
            }
        } header: {
            Text(CoordinatorMemoryWords.title)
        } footer: {
            Text(CoordinatorMemoryWords.explanation)
        }
        .accessibilityIdentifier("coordinator-memory")
    }

    private func deleteButton(_ note: CoordinatorMemory.Note) -> some View {
        Button("Delete", systemImage: "trash", role: .destructive) {
            Task { if await model.forgetCoordinatorNote(note.id) { notes?.removeAll { $0.id == note.id } } }
        }
    }
}
