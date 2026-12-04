import FardeskStore
import SwiftUI

/// Root: sessions grouped by machine in the sidebar, the open session in the detail column.
struct MachinesView: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator

    private var routeBinding: Binding<Route?> {
        Binding(get: { coordinator.route }, set: { coordinator.route = $0 })
    }

    @ViewBuilder
    private func screen(_ route: Route) -> some View {
        switch route {
        case .session(let ref): SessionView(ref: ref).id(ref)
        case .coordinator: CoordinatorScreen()
        case .older(let machineID): OlderChatsScreen(machineID: machineID).id(machineID)
        }
    }

    /// The split view, or with the DEBUG launch arguments a stack (`-FardeskStack`) or a plain list (`-FardeskPlainList`).
    @ViewBuilder
    private var container: some View {
        if DebugFlags.plainList {
            List(model.state.machines) { Text($0.shownName) }
        } else if DebugFlags.stack {
            NavigationStack {
                SessionListView().navigationDestination(item: routeBinding) { screen($0) }
            }
        } else {
            NavigationSplitView {
                SessionListView().navigationSplitViewColumnWidth(min: 300, ideal: 380, max: 480)
            } detail: {
                NavigationStack {
                    if let route = coordinator.route {
                        screen(route)
                    } else {
                        ContentUnavailableView("No chat selected", systemImage: "terminal")
                    }
                }
            }
        }
    }

    var body: some View {
        @Bindable var coordinator = coordinator
        let _ = Breadcrumbs.mark("view MachinesView")
        container
        .confirmsKill()
        .confirmsStartFresh()
        .haptic(Haptics.failed, trigger: model.failureSignal)
        .sheet(isPresented: $coordinator.showsSettings) { SettingsView() }
        .sheet(isPresented: $coordinator.showsNewSession, onDismiss: {
            coordinator.newSessionPreset = nil
            coordinator.newSessionReplaces = nil
        }) {
            NewSessionView(preset: coordinator.newSessionPreset, replacing: coordinator.newSessionReplaces)
        }
        .sheet(isPresented: Binding(get: { coordinator.terminalTarget != nil }, set: { if !$0 { coordinator.terminalTarget = nil } })) {
            if let ref = coordinator.terminalTarget { TerminalCommandSheet(ref: ref) }
        }
        // A chat a Try again started (a resume, a fork) opens once.
        .onChange(of: model.chatToOpen) { _, chat in
            guard let chat else { return }
            model.chatToOpen = nil
            coordinator.selection = chat
        }
        .alert(
            "Something went wrong",
            isPresented: Binding(get: { model.lastError != nil }, set: { if !$0 { model.dismissError() } })
        ) {
            // A failure of a computer: Try again, and Report when it was recorded (`FailureWays`; FailureWaysView's words).
            if let failure = model.lastErrorFailure {
                ForEach(model.failureWays(for: failure), id: \.self) { way in
                    Button(way.title) { alertAction(way, failure) }
                }
            }
            Button("OK", role: .cancel) { model.dismissError() }
        } message: {
            Text(model.lastError ?? "")
        }
    }

    /// The alert closes with every tap; a report says on the list what became of it.
    private func alertAction(_ way: FailureWay, _ failure: FailureContext) {
        if let chat = model.act(way, on: failure) { coordinator.selection = chat }
        model.dismissError()
    }
}
