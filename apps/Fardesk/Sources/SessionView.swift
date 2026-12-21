import FardeskModels
import FardeskStore
import SwiftUI

/// Mockups 02 to 04: the feed, the sticky request card and the composer of one session.
struct SessionView: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    let ref: SessionRef
    /// Shown instead of the session's own title (the Coordinator).
    var title: String?
    @State private var selectedChat: SelectedText?
    @State private var composerFocus = ComposerFocus()

    private var machine: MachineState? { try? model.state.machine(id: ref.machineID) }
    private var session: SessionSummary? { model.sessionOrBrowsed(ref) }

    var body: some View {
        Group {
            if let machine, let session {
                content(machine: machine, session: session)
            } else if let log = model.stepLogs[ref] {
                VStack { Spacer(); StepLogView(log: log).padding(.horizontal); Spacer() }
            } else {
                ChatMissingView(ref: ref)
            }
        }
        .task(id: ref) { await model.openSession(ref) }
        .onDisappear { model.leaveSession(ref) }
        // A new chat that moved to the id its computer picked: the screen follows it (the Coordinator has its own route).
        .onChange(of: model.startedSessions[ref], initial: true) { _, moved in
            if title == nil, let moved { coordinator.selection = moved }
        }
        // The owner's held message went into the new conversation that took this chat's place (#246): the screen follows
        // it there, only now (not `initial`: the old chat opened later stays the old chat). The Coordinator's screen
        // follows its own chat id.
        .onChange(of: model.continuedChats[ref]) { _, moved in
            if title == nil, let moved { coordinator.selection = moved }
        }
        .sheet(item: $selectedChat) { SelectableTextSheet(title: "Chat", text: $0.text) }
        // What is tapped in this chat (a copy, its menu) is said in this chat (#202).
        .environment(\.noticeScope, .session(ref))
    }

    private func copyChat(_ blocks: [FeedBlock]) {
        Clipboard.copy(ChatTranscriptText.chat(blocks))
        model.tell("Copied the whole chat", failed: false, in: .session(ref))
    }

    private func content(machine: MachineState, session: SessionSummary) -> some View {
        let _ = Breadcrumbs.mark("view SessionView")
        let box = model.feeds.box(for: ref)
        let presentation = SessionPresentation(session: session, now: Date(), agents: machine.machine?.agents)
        let line = SessionHeaderLine(session: session, machineName: machine.shownName, homeTag: HomeTag.text(for: session, machineHomes: machine.homeNames))
        // The composer is sized first and the feed takes what is left above it (#222). Should the rest still not
        // fit (a five-line text, pictures and files at 320 pt with the keyboard open), the stack keeps its bottom edge on
        // the keyboard and gives up space at the top: the field and Send never go under the keyboard.
        return VStack(spacing: 0) {
            if let tasklist = TasklistPresentation(session: session) { TasklistBar(presentation: tasklist).id(ref) }
            FeedView(ref: ref, box: box).id(ref).environment(\.attachmentSession, ref)
            if let failure = model.newChatFailure(ref) { NewChatFailureCard(ref: ref, failure: failure) }
            ComposerBar(ref: ref, session: session, mode: presentation.composerMode).layoutPriority(1)
        }
        .frame(minHeight: 0, maxHeight: .infinity, alignment: .bottom)
        .settlesComposerBanner(model.draftKey(for: ref), in: model)
        .environment(composerFocus)
        .onAppear { TapClock.finish("session.open", model: model) }
        .readsAloud(box: box, status: session.status)
        .keepsScreenAwake(.workingChat, when: session.status == .working)
        .navigationTitle(title ?? session.displayTitle)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        // A solid bar: chat lines scrolling under it showed through and made the title and the status word hard to read.
        .toolbarBackground(.visible, for: .navigationBar)
        #else
        // The chat header in the middle (title over the state line) is the chat's title on the Mac too. The Mac also
        // put the navigation title at the left of the bar, so the title stood there twice (#253). The window keeps
        // the title (Window menu, Mission Control); only the bar leaves it out.
        .toolbar(removing: .title)
        #endif
        .toolbar {
            ToolbarItem(placement: .principal) {
                SessionTitleView(ref: ref, title: title ?? session.displayTitle, line: line, session: session, machineName: machine.shownName)
            }
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    SessionActionButtons(ref: ref, session: session)
                    Section {
                        Button("Copy Chat", systemImage: "doc.on.doc") { copyChat(box.feed.blocks) }
                            .accessibilityIdentifier("action-copy-chat")
                        Button("Select Chat Text", systemImage: "text.cursor") { selectedChat = SelectedText(ChatTranscriptText.chat(box.feed.blocks)) }
                            .accessibilityIdentifier("action-select-chat")
                    }
                    .disabled(box.feed.blocks.isEmpty)
                } label: {
                    Text("Actions").font(.body.weight(.semibold)).frame(minHeight: Metrics.touchTarget).contentShape(.rect)
                }
                .accessibilityIdentifier("session-actions")
            }
        }
    }

}
