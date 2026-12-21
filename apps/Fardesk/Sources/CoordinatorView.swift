import FardeskStore
import SwiftUI

/// The Coordinator's row at the end of the sessions list: the same row as "Older chats", with the chat badge on its
/// icon while an answer waits there unseen.
struct CoordinatorRow: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ListLinkRow(title: CoordinatorPresentation.title, route: .coordinator, identifier: "coordinator-row",
                    symbol: CoordinatorPresentation.symbol, badge: model.coordinatorBadge)
            .disabledInDemo(.coordinator)
    }
}

/// The Coordinator button of the main toolbar (STATES.md K1-K3): black while the coordinator can be used, grey when it
/// is off on the hub (a sheet says so) or the hub is not online (the hub's reason sheet). The chat badge sits on its
/// corner while an answer waits there unseen (the same badge as the rows).
struct CoordinatorToolbarButton: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    let button: CoordinatorButton
    @State private var offHub: String?
    @State private var hubReason: OfflineReason?

    var body: some View {
        Button(action: tap) {
            ToolbarIcon(systemName: CoordinatorPresentation.symbol)
                .foregroundStyle(button.showsDot ? Color.secondary : Color.primary)
                .stateBadgeCorner(model.coordinatorBadge, size: 18, offset: -6)
        }
        .disabledInDemo(.coordinator)
        .accessibilityLabel(CoordinatorPresentation.title)
        .accessibilityValue(button.showsDot ? "Not available" : "Available")
        .accessibilityIdentifier("coordinator-button")
        .sheet(item: $hubReason) { OfflineReasonSheet(reason: $0) }
        .sheet(isPresented: $offHub.isPresent()) {
            CoordinatorOffSheet(hubName: offHub ?? "")
        }
    }

    private func tap() {
        switch button {
        case .available:
            if coordinator.route != .coordinator { TapClock.start("coordinator.open") }
            coordinator.route = .coordinator
        case .off(let hubName): offHub = hubName
        case .hubOffline(let reason): hubReason = reason
        }
    }
}

/// K2: the coordinator is switched off on the hub.
private struct CoordinatorOffSheet: View {
    let hubName: String

    var body: some View {
        InfoSheet(title: CoordinatorPresentation.title, identifier: "coordinator-off-sheet") {
            Text(CoordinatorPresentation.offSheetText(hubName: hubName)).font(.body)
        }
    }
}

/// The Coordinator screen. It never changes the selection: with a session it is the normal feed and composer
/// titled "Coordinator", without one the empty state, suggestions and the composer. It opens without waiting for the network.
struct CoordinatorScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator

    var body: some View {
        let _ = Breadcrumbs.mark("view CoordinatorScreen")
        Group {
            if !model.coordinatorEnabled {
                CoordinatorOff(machineName: model.hubDisplayName)
            } else if let ref = model.coordinatorRef {
                SessionView(ref: ref, title: CoordinatorPresentation.title)
            } else {
                EmptyCoordinator()
            }
        }
        // A text put into the composer from elsewhere (`openCoordinator(filling:)`) makes the composer again: it starts
        // with the kept text, which holds the owner's own words and the new text.
        .id(coordinator.coordinatorFills)
        .onAppear { TapClock.finish("coordinator.open", model: model) }
        .task { await model.refreshCoordinator() }
    }
}

/// The machine runs no Coordinator (config `coordinator.enabled` is false): said in words instead of a composer that cannot work.
private struct CoordinatorOff: View {
    let machineName: String

    var body: some View {
        ContentUnavailableView {
            Label(CoordinatorPresentation.title, systemImage: CoordinatorPresentation.symbol)
        } description: {
            Text(CoordinatorPresentation.offText(machineName: machineName))
        }
        .navigationTitle(CoordinatorPresentation.title)
    }
}

/// No coordinator session yet: the empty state and the composer; the first message starts it.
private struct EmptyCoordinator: View {
    @Environment(AppModel.self) private var model

    private var pendingRef: SessionRef? { model.coordinatorPendingRef }
    private var hubName: String { model.hubDisplayName }

    var body: some View {
        VStack(spacing: 0) {
            let pending = pendingRef.map { model.outbox.pending(for: $0) } ?? []
            if pending.isEmpty {
                ContentUnavailableView {
                    Label(CoordinatorPresentation.title, systemImage: CoordinatorPresentation.symbol)
                } description: {
                    Text(CoordinatorPresentation.emptyStateText)
                } actions: {
                    VStack(spacing: 8) {
                        ForEach(CoordinatorPresentation.suggestions, id: \.self) { suggestion in
                            Button(suggestion) { Task { await ask(OutgoingMessage(text: suggestion)) } }
                                .buttonStyle(.fardeskSecondary)
                        }
                    }
                }
            } else {
                ScrollView {
                    VStack(alignment: .trailing, spacing: 12) {
                        ForEach(pending) { PendingMessageRow(message: $0) }
                        if let ref = pendingRef, let log = model.stepLogs[ref] { StepLogView(log: log) }
                    }
                    .padding()
                }
            }
            NoticeRow(scope: .list).padding(.horizontal)
            // The Coordinator keeps one draft: it is there again in its chat once that exists (#194).
            MessageField(draftKey: .coordinator) { await ask($0.outgoing) }
                .padding()
                .background(.bar)
        }
        .settlesComposerBanner(.coordinator, in: model)
        .navigationTitle(CoordinatorPresentation.title)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .navigationSubtitle(CoordinatorPresentation.screenSubtitle(machine: hubName))
    }

    /// The message shows at once as queued; the screen turns into the feed when the session exists. The app lock's send
    /// gate is asked first, as in every chat (#331).
    @discardableResult
    private func ask(_ message: OutgoingMessage) async -> Bool {
        // The Coordinator's one draft can hold a quote chosen in its chat (#448): it goes in front of the words.
        let outgoing = model.quoting(message, in: .coordinator)
        let sent = await model.askCoordinatorComposed(outgoing, gate: BiometricGate.confirm)
        if sent { model.quoteSent(in: .coordinator) }
        return sent
    }
}
