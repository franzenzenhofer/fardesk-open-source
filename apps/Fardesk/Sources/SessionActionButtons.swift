import FardeskModels
import FardeskStore
import SwiftUI

/// Every action on a session, used by the "Actions" menu and the row's context menu. Every item has its words:
/// Fix it and the three that matter most first (Clear, Compact, End chat), then Edit chat (name, colour, picture and pin
/// live in its sheet), the rest below, the rarely used ones in "More". A stopped chat also has Resume from summary and
/// Start fresh. One list for every agent: each item shows only when the session's capabilities allow it (a chat Fardesk
/// cannot write to keeps naming, colouring, Mute, Reload and Copy ID). The Coordinator's chat has its Memory in place of
/// Edit chat, and nothing that is about one session on a computer. In the demo the whole set is greyed: nothing in it
/// reaches a real computer.
struct SessionActionButtons: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    /// The chat's own place when the menu is the chat's, the list when it is a list row's.
    @Environment(\.noticeScope) private var noticeScope
    let ref: SessionRef
    let session: SessionSummary
    /// Counts every chosen item: the one haptic tap of the menu (also used by `moveButton` and `sayButton`).
    @State private var taps = 0

    var body: some View {
        Group {
            Section {
                if session.isWritable, !isCoordinator { fixItButton }
                if session.can(.clear) { moveButton("Clear", "eraser", model.clear) }
                if session.can(.compact) { moveButton("Compact", "rectangle.compress.vertical", model.compact) }
                if session.can(.end) { EndSessionButton(ref: ref, session: session, didChoose: { taps += 1 }) }
            }
            Section {
                Button(isCoordinator ? CoordinatorMemoryWords.menu : ChatActionWords.editChat, systemImage: isCoordinator ? "list.bullet.rectangle" : "pencil") {
                    taps += 1
                    coordinator.selection = ref
                    coordinator.infoTarget = ref
                }
                .accessibilityIdentifier(isCoordinator ? "action-memory" : "action-edit-chat")
            }
            if session.status == .ended { stoppedActions }
            Section {
                if session.can(.interrupt) {
                    sayButton(ChatActionWords.stopTurn, FardeskSymbol.stop) { await model.stop(ref) }
                }
                if session.can(.takeover) { moveButton("Take over", "arrow.down.right.and.arrow.up.left", model.takeover) }
                if session.can(.resume) { moveButton("Resume", "play.circle", model.resume) }
                sayButton(session.muted ? "Unmute" : "Mute", session.muted ? "bell" : "bell.slash") { await model.mute(!session.muted, ref) }
                // A chat Fardesk writes to keeps the rarely used actions in "More"; a read only one has only these two, so they stay in the list.
                if session.isWritable { Menu("More", systemImage: "ellipsis.circle") { moreActions } } else { moreActions }
            }
        }
        .disabledInDemo(.sessionActions)
        .haptic(Haptics.actionChosen, trigger: taps)
    }

    private var isCoordinator: Bool { session.isCoordinatorChat }

    /// The two ways on for a stopped chat besides typing a message into it (which resumes it).
    @ViewBuilder
    private var stoppedActions: some View {
        Section {
            if session.can(.resume) {
                moveButton(ChatActionWords.resumeFromSummary, "text.badge.checkmark", model.compact)
            }
            if session.isWritable {
                Button(ChatActionWords.startFresh, systemImage: "plus.bubble") { startFresh() }.accessibilityIdentifier("action-start-fresh")
            }
        }
    }

    /// A new chat in the same folder, home, agent, mode and model, opened at once once confirmed (`StartFreshConfirmation`).
    private func startFresh() {
        taps += 1
        coordinator.startFreshTarget = StartFreshTarget(ref: ref, session: session)
    }

    /// Reload and Copy ID are for every chat; the rest follows what can be done with it.
    @ViewBuilder
    private var moreActions: some View {
        if session.can(.fork) { moveButton("Fork", "arrow.triangle.branch", model.fork) }
        ChangeModelMenu(ref: ref, session: session) { taps += 1 }
        Button("Reload chat", systemImage: "arrow.clockwise") { taps += 1; Task { await model.reloadChat(ref) } }
            .accessibilityIdentifier("action-reload-chat")
        if session.can(.openTerminal), model.canOpenOnComputer(ref.machineID) {
            sayButton("Open on computer", "macwindow") { await model.openOnComputer(ref) }
                .accessibilityIdentifier("action-open-on-computer")
        }
        if session.isWritable {
            if !isCoordinator { Button("Terminal command", systemImage: "terminal") { taps += 1; coordinator.terminalTarget = ref } }
            PinLiveActivityButton(ref: ref)
        }
        if !isCoordinator { copyIDButton }
        if let mode = session.permissionMode { Label("Mode: \(mode.label)", systemImage: "lock.shield") }
    }

    private var copyIDButton: some View {
        Button("Copy chat ID", systemImage: "doc.on.doc") {
            taps += 1
            Clipboard.copy(session.id)
            model.tell("Copied the chat ID of \"\(session.displayTitle)\"", failed: false, in: noticeScope)
        }
    }

    private var action: ChatRowAction {
        ChatRowAction(model: model, coordinator: coordinator, ref: ref, title: session.displayTitle)
    }

    /// An item whose action ends in another chat (or this one): its name is its title and the words of its notices.
    /// Fix it starts the chat's repair; its progress shows in the chat under its cards (`ChatRepairRow`), so a row's menu
    /// shows that chat, never a helper's (#566).
    private var fixItButton: some View {
        Button("Fix it", systemImage: "wrench.and.screwdriver") {
            taps += 1
            model.fixIt(ref)
            if noticeScope != .session(ref) { coordinator.selection = ref }
        }
        .accessibilityIdentifier("action-fix-it")
    }

    private func moveButton(_ name: String, _ symbol: String, _ run: @escaping (SessionRef) async -> SessionRef?) -> some View {
        Button(name, systemImage: symbol) { if action.move(name, run) { taps += 1 } }
    }

    /// An item whose action stays where it is (`ChatRowAction.say`).
    private func sayButton(_ name: String, _ symbol: String, _ run: @escaping () async -> Bool) -> some View {
        Button(name, systemImage: symbol) {
            taps += 1
            action.say(name, run)
        }
    }
}

/// End session: stops Claude and closes its terminal tab when it has one (one action, confirmed first).
struct EndSessionButton: View {
    @Environment(SessionCoordinator.self) private var coordinator
    let ref: SessionRef
    let session: SessionSummary
    let didChoose: () -> Void

    var body: some View {
        if session.status != .ended {
            Button(ChatActionWords.endChat, systemImage: "xmark.octagon", role: .destructive) { didChoose(); coordinator.killTarget = ref }
        }
    }
}

/// The confirmation every end goes through, attached once at the top of the screen. After it ended, the
/// session screen closes and the list shows.
struct KillConfirmation: ViewModifier {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator

    func body(content: Content) -> some View {
        content.confirmationDialog(
            ChatActionWords.endChatQuestion,
            isPresented: Bindable(coordinator).killTarget.isPresent(),
            titleVisibility: .visible
        ) {
            Button(ChatActionWords.endChat, role: .destructive) { kill() }
            Button("Cancel", role: .cancel) { coordinator.killTarget = nil }
        }
    }

    private func kill() {
        guard let ref = coordinator.killTarget else { return }
        coordinator.killTarget = nil
        Task {
            await BiometricGate.run(.endSession) {
                // From the list the row says "Ending..." at once; in the open chat its feed says it.
                let ended = coordinator.selection == ref ? await model.kill(ref, closeTab: true) : await model.endFromList(ref)
                guard ended else { return }
                if coordinator.selection == ref { coordinator.selection = nil }
            }
        }
    }
}

extension View {
    func confirmsKill() -> some View { modifier(KillConfirmation()) }
}
