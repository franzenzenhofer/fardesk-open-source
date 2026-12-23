import FardeskStore
import SwiftUI

/// The Coordinator's chat: the first row of the list, above all computers (owner, 2026-12-23), drawn like every other
/// chat. It opens in every state; while its computer does not answer the row says why (STATES.md K1-K3).
struct CoordinatorChatRow: View {
    @Environment(AppModel.self) private var model
    @Environment(SharedClock.self) private var clock
    @Environment(\.rowLook) private var look

    var body: some View {
        if let row = model.coordinatorRow(look: look, now: clock.now) {
            SessionRowContent(ref: row.ref, value: row.value, identifier: "coordinator-row")
                .tag(Route.coordinator)
                .contextMenu { if let session = row.session { SessionActionButtons(ref: row.ref, session: session) } }
        }
    }
}

/// The Coordinator's screen: the normal feed and composer titled "Coordinator"; while nothing was said yet what it can
/// do, suggestions and the composer. It opens without waiting for the network.
struct CoordinatorScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator

    var body: some View {
        let _ = Breadcrumbs.mark("view CoordinatorScreen")
        Group {
            if !model.coordinatorEnabled {
                CoordinatorOff(machineName: model.coordinatorMachineName)
            } else if let ref = model.coordinatorRef, !model.coordinatorIsEmpty {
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

/// Nothing was said yet: what the Coordinator can do and the composer.
private struct EmptyCoordinator: View {
    @Environment(AppModel.self) private var model

    private var pendingRef: SessionRef? { model.coordinatorPendingRef }

    var body: some View {
        VStack(spacing: 0) {
            let pending = pendingRef.map { model.outbox.pending(for: $0) } ?? []
            if pending.isEmpty {
                ContentUnavailableView {
                    VStack(spacing: 12) {
                        AppLogoImage()
                        Text(CoordinatorPresentation.title)
                    }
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
        .navigationSubtitle(CoordinatorPresentation.screenSubtitle(machine: model.coordinatorMachineName))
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
