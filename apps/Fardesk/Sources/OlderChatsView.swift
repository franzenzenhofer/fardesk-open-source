import FardeskModels
import FardeskSearch
import FardeskStore
import SwiftUI

/// The last row of a machine's section: opens the screen with every chat of that machine the list does not show.
struct OlderChatsRow: View {
    let machineID: UUID

    var body: some View {
        ListLinkRow(title: "Older chats", route: .older(machineID), identifier: "older-chats-row", titleColour: .secondary)
    }
}

/// Every chat of one machine that is not in the main list, newest first, with a search. The machine is asked when the
/// screen opens; what is already shown stays while it answers.
struct OlderChatsScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    @AppStorage(ColourCoding.key) private var automaticColours = ColourCoding.defaultValue
    @AppStorage(DefaultPictureStyle.key) private var pictureStyle = DefaultPictureStyle.defaultValue
    let machineID: UUID
    @State private var all: [SessionSummary]?
    /// What the last reads said: only a read that succeeded can say "No older chats" (R15).
    @State private var readState = OlderChatsLoad()
    @Environment(\.searchFeed) private var searchFeed
    /// The search over this computer's chats on the phone (the app's one index, scoped to this computer).
    @State private var search: ChatSearch?

    /// What the field is: no field before this screen made one, the search itself, or an index that did not open, which
    /// is said with a retry instead of a field that swallows typing (#534).
    private var searchField: SearchFieldState { .of(searchFeed, search) }
    /// Chats pinned with a tap: they leave this screen at once (a pinned chat joins the main list) and come back when
    /// the machine refuses. Resume runs as everywhere else (`ChatRowAction`), and both say what happened in the list's
    /// line, which this screen shows at its top: one sentence per failure, the same words as the Actions menu.
    @State private var pinned = OptimisticRemoval<String>()
    @State private var resumeTaps = 0

    private var machine: MachineState? { try? model.state.machine(id: machineID) }

    /// The read of this screen, else what the model kept from the last one: the list is there in the first frame.
    private var source: [SessionSummary]? { all ?? model.browsedSessions(on: machineID) }

    private var searching: Bool { search?.hasWords == true }

    /// Sorted once per body, from the `source` the body already read; while words are in the field, the search's hits
    /// among them, in the search's order, with their marks.
    private func shown(of source: [SessionSummary]?) -> [(session: SessionSummary, marks: RowMarks?)] {
        let older = (machine.map { OlderChats.older(all: source ?? [], machine: $0) } ?? []).filter { !pinned.isRemoved($0.id) }
        guard searching, let search else { return older.map { ($0, nil) } }
        let byID = Dictionary(older.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let hits = search.result?.hits(among: Set(byID.keys)) ?? []
        return hits.compactMap { hit in
            byID[hit.chat.sessionID].map { ($0, RowMarks(SearchRowText(hit: hit, session: $0, computer: nil))) }
        }
    }

    var body: some View {
        let source = source
        let shown = shown(of: source)
        List {
            status(status: readState.status(isEmpty: shown.isEmpty, cachedRows: source != nil, searching: searching), isEmpty: shown.isEmpty)
            ListNoticeSection()
            if searching, search?.standing.needsRetry == true { SearchRetryRow() }
            ForEach(shown, id: \.session.id) { row($0.session, marks: $0.marks) }
            if searching, let search {
                let more = search.standing.needsRetry ? 0 : search.result?.more ?? 0
                SearchMore(count: more)
                SearchNetRow(query: search.query, scope: .olderChats(on: machineID), computer: machine?.shownName,
                             found: search.outcome { shown.count + $0.more })
            }
        }
        .navigationTitle("Older chats")
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .chatSearchField(searchField, place: .onTop)
        .refreshable { await load() }
        .haptic(Haptics.actionChosen, trigger: pinned.taps + resumeTaps)
        .task(id: machineID) {
            if search == nil { search = searchFeed?.makeSearch(scope: .olderChats(on: machineID)) }
            await load()
        }
    }

    @ViewBuilder
    private func status(status: OlderChatsLoad.Status, isEmpty: Bool) -> some View {
        switch status {
        case .failed(let rowsShown):
            VStack(alignment: .leading, spacing: 6) {
                Text(OlderChatsLoad.failureLine(machine: machine?.shownName ?? "this computer", rowsShown: rowsShown)).font(.body)
                Button("Try again") { Task { await load() } }.buttonStyle(.borderless).underline().foregroundStyle(.primary)
            }
        case .reading:
            SpinnerLine("Reading older chats...")
        case .searching:
            if let search, isEmpty, search.isCurrent {
                SearchNoMatch(text: SearchWords.noMatch(search.query, scope: .olderChats(on: machineID), computer: machine?.shownName))
            }
        case .noOlderChats:
            Text("No older chats.").font(.body).foregroundStyle(.secondary)
        case .none:
            EmptyView()
        }
    }

    private func row(_ session: SessionSummary, marks: RowMarks?) -> some View {
        let ref = SessionRef(machineID: machineID, sessionID: session.id)
        let action = ChatRowAction(model: model, coordinator: coordinator, ref: ref, title: session.displayTitle)
        let actions = OlderChatActions(
            session: session,
            isResuming: action.isRunning,
            resume: { if action.move("Resume", model.resume) { resumeTaps += 1 } },
            pin: { pin(session, ref) }
        )
        let look = SessionRowLook(automaticColours: automaticColours, pictureStyle: pictureStyle)
        return Button { coordinator.selection = ref } label: {
            VStack(alignment: .leading, spacing: 4) {
                SessionRowContent(ref: ref, value: SessionRowValue(SessionRowInputs(session: session, look: look, now: Date())), marks: marks)
                if action.isRunning {
                    SpinnerLine("Resuming...", font: .subheadline)
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("older-chat-\(session.id)")
        .swipeActions(edge: .trailing) { actions }
        .contextMenu { actions }
    }

    /// The row leaves this screen at once (a pinned chat joins the main list); it returns when the machine refuses, and
    /// the model's notice says why (`AppModel.label`), so the removal shows no line of its own.
    private func pin(_ session: SessionSummary, _ ref: SessionRef) {
        $pinned.remove(session.id, refusal: nil, { await model.label(.pin(true), ref) }) { done in
            guard done else { return }
            await model.refresh(machine: ref.machineID)
            pinned.forget(session.id)
        }
    }

    private func load() async {
        readState.begin()
        let sessions = await model.allSessions(on: machineID)
        readState.finish(read: sessions != nil, cancelled: sessions == nil && Task.isCancelled)
        if let sessions { all = sessions }
    }
}

/// What an older chat offers: Resume (a stopped one) and Pin (it returns to the main list). Greyed in the demo.
private struct OlderChatActions: View {
    let session: SessionSummary
    let isResuming: Bool
    let resume: () -> Void
    let pin: () -> Void

    var body: some View {
        Group {
            if session.status == .ended, session.can(.resume) {
                Button("Resume", systemImage: "play.circle", action: resume).disabled(isResuming)
            }
            Button("Pin", systemImage: "pin", action: pin)
        }
        .disabledInDemo(.sessionActions)
    }
}
