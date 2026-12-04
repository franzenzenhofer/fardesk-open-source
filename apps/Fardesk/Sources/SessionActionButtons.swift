import FardeskModels
import FardeskStore
import SwiftUI

/// Every action on a session, used by the "Actions" menu and the row's context menu. Every item has its words:
/// Fix it and the three that matter most first (Clear, Compact, End chat), then Edit chat (name, colour, picture and pin
/// live in its sheet), the rest below, the rarely used ones in "More". A stopped chat also has Resume from summary and
/// Start fresh. One list for every agent: each item shows only when the session's capabilities allow it (a chat Fardesk
/// cannot write to keeps naming, colouring, Mute, Reload and Copy ID). In the demo the whole set is greyed: nothing in
/// it reaches a real computer.
struct SessionActionButtons: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    /// The chat's own place when the menu is the chat's, the list when it is a list row's.
    @Environment(\.noticeScope) private var noticeScope
    let ref: SessionRef
    let session: SessionSummary
    /// Counts every chosen item: the one haptic tap of the menu (also used by `move` and `say`).
    @State private var taps = 0

    var body: some View {
        Group {
            Section {
                if session.isWritable { Button("Fix it", systemImage: "wrench.and.screwdriver") { move("Fix it", model.fixIt) }.accessibilityIdentifier("action-fix-it") }
                if session.can(.clear) { Button("Clear", systemImage: "eraser") { move("Clear", model.clear) } }
                if session.can(.compact) { Button("Compact", systemImage: "rectangle.compress.vertical") { move("Compact", model.compact) } }
                if session.can(.end) { EndSessionButton(ref: ref, session: session, didChoose: { taps += 1 }) }
            }
            Section {
                Button(ChatActionWords.editChat, systemImage: "pencil") {
                    taps += 1
                    coordinator.selection = ref
                    coordinator.infoTarget = ref
                }
                .accessibilityIdentifier("action-edit-chat")
            }
            if session.status == .ended { stoppedActions }
            Section {
                if session.can(.interrupt) {
                    Button(ChatActionWords.stopTurn, systemImage: FardeskSymbol.stop) { say(ChatActionWords.stopTurn) { await model.stop(ref) } }
                }
                if session.can(.takeover) { Button("Take over", systemImage: "arrow.down.right.and.arrow.up.left") { move("Take over", model.takeover) } }
                if session.can(.resume) { Button("Resume", systemImage: "play.circle") { move("Resume", model.resume) } }
                Button(session.muted ? "Unmute" : "Mute", systemImage: session.muted ? "bell" : "bell.slash") {
                    say(session.muted ? "Unmute" : "Mute") { await model.mute(!session.muted, ref) }
                }
                // A chat Fardesk writes to keeps the rarely used actions in "More"; a read only one has only these two, so they stay in the list.
                if session.isWritable { Menu("More", systemImage: "ellipsis.circle") { moreActions } } else { moreActions }
            }
        }
        .disabledInDemo(.sessionActions)
        .haptic(Haptics.actionChosen, trigger: taps)
    }

    /// The two ways on for a stopped chat besides typing a message into it (which resumes it).
    @ViewBuilder
    private var stoppedActions: some View {
        Section {
            if session.can(.resume) {
                Button(ChatActionWords.resumeFromSummary, systemImage: "text.badge.checkmark") { move(ChatActionWords.resumeFromSummary, model.compact) }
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
        if session.can(.fork) { Button("Fork", systemImage: "arrow.triangle.branch") { move("Fork", model.fork) } }
        ChangeModelMenu(ref: ref, session: session) { taps += 1 }
        Button("Reload chat", systemImage: "arrow.clockwise") { taps += 1; Task { await model.reloadChat(ref) } }
            .accessibilityIdentifier("action-reload-chat")
        if session.can(.openTerminal), model.canOpenOnComputer(ref.machineID) {
            Button("Open on computer", systemImage: "macwindow") { say("Open on computer") { await model.openOnComputer(ref) } }
                .accessibilityIdentifier("action-open-on-computer")
        }
        if session.isWritable {
            Button("Terminal command", systemImage: "terminal") { taps += 1; coordinator.terminalTarget = ref }
            PinLiveActivityButton(ref: ref)
        }
        Button("Copy chat ID", systemImage: "doc.on.doc") {
            taps += 1
            Clipboard.copy(session.id)
            model.tell("Copied the chat ID of \"\(session.displayTitle)\"", failed: false, in: noticeScope)
        }
        if let mode = session.permissionMode { Label("Mode: \(mode.label)", systemImage: "lock.shield") }
    }

    /// An action that ends in another chat (or this one). Tapped on the list, nothing of the chat is on screen, so
    /// the list says at once what was started and, when it did not work, that it did not. A second tap while it
    /// runs does nothing.
    private func move(_ name: String, _ action: @escaping (SessionRef) async -> SessionRef?) {
        guard coordinator.runningRowActions.insert(ref).inserted else { return }
        taps += 1
        let onList = coordinator.selection != ref
        if onList { model.tell("\(name): \"\(session.displayTitle)\"...", failed: false) }
        Task {
            let opened = await action(ref)
            coordinator.runningRowActions.remove(ref)
            coordinator.selection = opened ?? coordinator.selection
            if opened == nil, onList { model.tell("\(name) failed for \"\(session.displayTitle)\". Open the chat to see why.", failed: true) }
        }
    }

    /// An action that stays where it is: the list says it at once and says when it did not work.
    private func say(_ name: String, _ action: @escaping () async -> Bool) {
        taps += 1
        let onList = coordinator.selection != ref
        if onList { model.tell("\(name): \"\(session.displayTitle)\"...", failed: false) }
        Task {
            let done = await action()
            if !done, onList { model.tell("\(name) failed for \"\(session.displayTitle)\". Open the chat to see why.", failed: true) }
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
            isPresented: Binding(
                get: { coordinator.killTarget != nil },
                set: { if !$0 { coordinator.killTarget = nil } }
            ),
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
