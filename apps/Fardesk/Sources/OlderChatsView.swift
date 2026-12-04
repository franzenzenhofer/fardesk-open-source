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
    @State private var failed = false
    @Environment(\.searchFeed) private var searchFeed
    /// The search over this computer's chats on the phone (the app's one index, scoped to this computer).
    @State private var search: ChatSearch?
    /// Marks kept here so a tap shows at once: chats being resumed, and chats pinned (they leave this screen).
    @State private var resuming: Set<String> = []
    @State private var pinned: Set<String> = []
    @State private var failure: String?
    @State private var tapCount = 0

    private var machine: MachineState? { try? model.state.machine(id: machineID) }

    /// The read of this screen, else what the model kept from the last one: the list is there in the first frame.
    private var source: [SessionSummary]? { all ?? model.browsedSessions(on: machineID) }

    private var searching: Bool { search?.hasWords == true }

    /// Sorted once per body, from the `source` the body already read; while words are in the field, the search's hits
    /// among them, in the search's order, with their marks.
    private func shown(of source: [SessionSummary]?) -> [(session: SessionSummary, marks: RowMarks?)] {
        let older = (machine.map { OlderChats.older(all: source ?? [], machine: $0) } ?? []).filter { !pinned.contains($0.id) }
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
            status(isReading: source == nil, isEmpty: shown.isEmpty)
            if let failure { Text(failure).font(.body).accessibilityIdentifier("older-chat-failed") }
            ForEach(shown, id: \.session.id) { row($0.session, marks: $0.marks) }
            if searching, let search {
                let more = search.result?.more ?? 0
                SearchMore(count: more)
                SearchNetRow(query: search.query, scope: .olderChats(on: machineID), computer: machine?.shownName,
                             found: search.isCurrent ? shown.count + more : nil)
            }
        }
        .navigationTitle("Older chats")
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .chatSearchField(search, hidesWhenScrolled: false)
        .refreshable { await load() }
        .haptic(Haptics.actionChosen, trigger: tapCount)
        .task(id: machineID) {
            if search == nil { search = searchFeed?.makeSearch(scope: .olderChats(on: machineID)) }
            await load()
        }
    }

    @ViewBuilder
    private func status(isReading: Bool, isEmpty: Bool) -> some View {
        if failed {
            VStack(alignment: .leading, spacing: 6) {
                Text("Could not read the older chats from \(machine?.shownName ?? "this computer").").font(.body)
                Button("Try again") { Task { await load() } }.buttonStyle(.borderless).underline().foregroundStyle(.primary)
            }
        } else if isReading {
            SpinnerLine("Reading older chats...")
        } else if let search, searching {
            if isEmpty, search.isCurrent {
                SearchNoMatch(text: SearchWords.noMatch(search.query, scope: .olderChats(on: machineID), computer: machine?.shownName))
            }
        } else if isEmpty {
            Text("No older chats.").font(.body).foregroundStyle(.secondary)
        }
    }

    private func row(_ session: SessionSummary, marks: RowMarks?) -> some View {
        let ref = SessionRef(machineID: machineID, sessionID: session.id)
        let actions = OlderChatActions(
            session: session,
            isResuming: resuming.contains(session.id),
            resume: { resume(session, ref) },
            pin: { pin(session, ref) }
        )
        let look = SessionRowLook(automaticColours: automaticColours, pictureStyle: pictureStyle)
        return Button { coordinator.selection = ref } label: {
            VStack(alignment: .leading, spacing: 4) {
                SessionRowContent(ref: ref, value: SessionRowValue(SessionRowInputs(session: session, look: look, now: Date())), marks: marks)
                if resuming.contains(session.id) {
                    SpinnerLine("Resuming...", font: .subheadline)
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("older-chat-\(session.id)")
        .swipeActions(edge: .trailing) { actions }
        .contextMenu { actions }
    }

    /// The row says "Resuming..." at once; a second tap is ignored until the machine answers.
    private func resume(_ session: SessionSummary, _ ref: SessionRef) {
        guard !resuming.contains(session.id) else { return }
        failure = nil
        tapCount += 1
        resuming.insert(session.id)
        Task {
            if let resumed = await model.resume(ref) {
                coordinator.selection = resumed
            } else {
                failure = "\"\(session.title)\" could not be resumed."
            }
            resuming.remove(session.id)
        }
    }

    /// The row leaves this screen at once (a pinned chat joins the main list); it returns when the machine refuses.
    private func pin(_ session: SessionSummary, _ ref: SessionRef) {
        guard !pinned.contains(session.id) else { return }
        failure = nil
        tapCount += 1
        _ = withAnimation(Motion.state) { pinned.insert(session.id) }
        Task {
            if await model.label(.pin(true), ref) {
                await model.refresh(machine: ref.machineID)
                pinned.remove(session.id)
                return
            }
            withAnimation(Motion.state) {
                _ = pinned.remove(session.id)
                failure = "\"\(session.title)\" could not be pinned."
            }
        }
    }

    private func load() async {
        failed = false
        guard let sessions = await model.allSessions(on: machineID) else {
            failed = source == nil
            return
        }
        all = sessions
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
