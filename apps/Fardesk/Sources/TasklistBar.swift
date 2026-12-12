import FardeskModels
import FardeskStore
import SwiftUI

/// The chat's tasklist (feature "tasklist"), pinned above the conversation: one line "Tasks 3 of 7 · Running the tests".
/// A tap opens the whole list in a sheet. Hidden when the chat has no tasks.
struct TasklistBar: View {
    let presentation: TasklistPresentation
    @State private var isOpen = false

    var body: some View {
        VStack(spacing: 0) {
            Button { isOpen = true } label: {
                HStack(spacing: 8) {
                    Image(systemName: "checklist")
                    Text(presentation.barText).font(.subheadline.weight(.semibold)).lineLimit(1)
                    Spacer(minLength: 8)
                    Image(systemName: "chevron.up").font(.footnote.weight(.semibold))
                }
                .foregroundStyle(.primary)
                .padding(.horizontal)
                .frame(minHeight: Metrics.touchTarget)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("tasklist-bar")
            .accessibilityLabel(presentation.barText)
            .accessibilityHint("Shows every task")
            Divider()
        }
        .background(.bar)
        .sheet(isPresented: $isOpen) { TasklistSheet(presentation: presentation) }
    }
}

/// Every task in full: Now, Open, Done, each with its standard symbol, the whole subject wrapped, Copy on a long press.
private struct TasklistSheet: View {
    let presentation: TasklistPresentation
    @Environment(AppModel.self) private var model
    /// The chat the task list belongs to: a copy is said there.
    @Environment(\.noticeScope) private var noticeScope

    var body: some View {
        NavigationStack {
            List {
                ForEach(presentation.sections) { section in
                    Section(section.title) {
                        ForEach(section.tasks) { task in
                            TaskRow(task: task)
                                .contextMenu {
                                    Button("Copy", systemImage: "doc.on.doc") {
                                        Clipboard.copy(task.subject)
                                        model.tell("Copied the task", failed: false, in: noticeScope)
                                    }
                                }
                        }
                    }
                }
            }
            .doneSheetBar(presentation.title, doneID: "tasklist-done")
        }
        .tint(.primary)
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        #if os(macOS)
        .frame(minWidth: 460, minHeight: 420)
        #endif
        .accessibilityIdentifier("tasklist-sheet")
    }
}

/// Symbol and words of a task state, in one table (follow-up: it belongs in TasklistPresentation in FardeskStore).
private enum TaskLook {
    static func symbol(_ status: TaskState) -> String {
        switch status {
        case .completed: "checkmark.circle.fill"
        case .inProgress: "circle.dotted"
        case .pending, .unknown: "circle"
        }
    }

    static func words(_ status: TaskState) -> String {
        switch status {
        case .completed: "Done"
        case .inProgress: "In progress"
        case .pending: "Not started"
        case .unknown: unknownStateText
        }
    }
}

private struct TaskRow: View {
    let task: SessionTask

    var body: some View {
        let isDone = task.status == .completed
        Label {
            Text(task.subject)
                .fontWeight(task.status == .inProgress ? .semibold : .regular)
                .foregroundStyle(isDone ? StateColor.inactive : Color.primary)
                .fixedSize(horizontal: false, vertical: true)
        } icon: {
            Image(systemName: TaskLook.symbol(task.status)).foregroundStyle(isDone ? StateColor.inactive : Color.primary)
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(TaskLook.words(task.status))
    }
}
