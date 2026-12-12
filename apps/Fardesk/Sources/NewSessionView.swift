import FardeskModels
import FardeskSearch
import FardeskStore
import SwiftUI

/// New chat (#216): choices only, one "Create chat" button at the bottom. The chat opens at once and its first message
/// is typed there. It opens with the last choices made on the computer, so New, then Create chat is enough.
struct NewSessionView: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    @Environment(\.dismiss) private var dismiss
    @State private var draft: NewSessionDraft
    /// The folders of `draft.folderMachineID`; shown only while that is the chosen machine.
    @State private var folders: [RecentFolder] = []
    /// "Find a folder" of the chosen computer (#214): a new one, with an empty field, for each computer; nil while the
    /// computer cannot list its folders.
    @State private var finder: FolderFinder?
    @State private var isCreating = false
    @State private var creating: Task<Void, Never>?
    /// "Also open on the computer" (owner, 2026-11-24): on by default and remembered for the next new chat.
    @AppStorage("newSession.openOnComputer") private var openOnComputer = true
    /// The last choices per computer (`NewChatMemory`).
    @AppStorage("newSession.lastChoices") private var memoryData = Data()
    /// The chat whose start failed and that this one replaces ("Change something"): its messages come along.
    private let replaces: SessionRef?

    init(preset: NewSessionDraft? = nil, replacing: SessionRef? = nil) {
        _draft = State(initialValue: preset ?? NewSessionDraft())
        replaces = replacing
    }

    /// Read from the one small list the model keeps, never from the whole state: activity rows must not rebuild this sheet.
    private var onlineMachines: [OnlineMachine] { model.onlineMachines }
    private var selected: OnlineMachine? { onlineMachines.first { $0.id == draft.machineID } }
    /// The agents a chat on the selected machine can run under; the sheet asks when there are several.
    private var agents: NewChatAgentChoice { draft.machineID.map(model.newChatAgents) ?? .unasked }
    /// The homes to ask about: those of the chosen agent; none while it has just one (the daemon then uses it).
    private var homeChoices: [String] { agents.homeChoices(draft.agentID, machineHomes: HomeTag.newSessionChoices(for: selected)) }
    /// The selected machine can start the chat in a visible terminal window (a Mac with Ghostty), and the agent takes it.
    private var canOpenOnComputer: Bool { (draft.machineID.map(model.canOpenOnComputer) ?? false) && agents.takes(draft.agentID).terminal }
    private var memory: NewChatMemory { NewChatMemory(data: memoryData) }

    var body: some View {
        let _ = Breadcrumbs.mark("view NewSessionView")
        NavigationStack {
            NewSessionForm(
                draft: $draft,
                rows: NewChatSheetRows(
                    machines: onlineMachines.count, agents: agents, pick: draft.agentID, homes: homeChoices,
                    models: selected?.models ?? [], canOpenOnComputer: canOpenOnComputer),
                machines: onlineMachines,
                folders: draft.folderFitsMachine ? folders : [],
                finder: finder,
                homes: homeChoices,
                agents: agents,
                models: selected?.models ?? [],
                permissionModes: NewSessionPresentation.permissionModes(for: selected),
                openOnComputer: $openOnComputer
            )
            .safeAreaInset(edge: .bottom, spacing: 0) {
                CreateChatBar(
                    notice: NewSessionPresentation.noMachineNotice(onlineCount: onlineMachines.count, hubStatus: model.hubStatus),
                    isBusy: isCreating, isEnabled: draft.canCreate && !isCreating, action: create)
            }
            .navigationTitle(replaces == nil ? "New chat" : "Change the new chat")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", role: .cancel) { dismiss() } }
            }
            .onAppear { TapClock.finish("newsession.open", model: model) }
            .task { selectMachine() }
            .onChange(of: onlineMachines.map(\.id)) { selectMachine() }
            .task(id: draft.machineID) { await loadFolders() }
        }
        .onDisappear { creating?.cancel() }
        #if os(macOS)
        .frame(minWidth: 480, idealWidth: 540, minHeight: 520, idealHeight: 640)
        #endif
    }

    /// The machine is chosen again whenever the online machines change: the sheet may open while the hub still connects.
    private func selectMachine() {
        let current = draft.machineID ?? memory.lastMachine
        draft.machineID = NewSessionPresentation.defaultMachine(current: current, online: onlineMachines.map(\.id))
        draft.keepModeAllowed(on: selected)
    }

    /// The last choices of the machine come back at once, its last folder list too; the fresh list replaces that one.
    /// Another machine brings its own choices, and an answer of the machine chosen before arrives too late to count (#238).
    private func loadFolders() async {
        guard let machineID = draft.machineID else { return }
        finder = makeFinder(on: machineID)
        draft.follow(remembered: memory.choices(for: machineID))
        draft.keepModeAllowed(on: selected)
        show(model.cachedRecentFolders(on: machineID)?.folders ?? [], of: machineID)
        guard let fresh = await model.recentFolders(on: machineID) else { return }
        show(fresh.folders, of: machineID)
    }

    private func makeFinder(on machineID: UUID) -> FolderFinder? {
        guard model.browsesFolders(on: machineID) else { return nil }
        let model = self.model
        return FolderFinder { query, limit in await model.searchFolders(query, limit: limit, on: machineID) }
    }

    private func show(_ list: [RecentFolder], of machineID: UUID) {
        guard draft.adopt(folders: list.map(\.path), of: machineID) else { return }
        folders = list
    }

    /// The chat opens at once; an agent or machine without an empty start creates it with the first message typed there.
    private func create() {
        guard let machineID = draft.machineID else { return }
        isCreating = true
        // Kept so that closing the sheet while Face ID is up cancels it: no chat is created for a sheet that is gone.
        creating = Task {
            let confirmed = await BiometricGate.confirm(.newSession)
            guard !Task.isCancelled else { return }
            guard confirmed else {
                isCreating = false
                return
            }
            let request = draft.request(homeChoices: homeChoices, inTerminal: canOpenOnComputer && openOnComputer, agents: agents)
            var kept = memory
            kept.remember(draft, home: request.home)
            memoryData = kept.data
            coordinator.selection = model.createChat(request, on: machineID, draft: draft, replacing: replaces)
            isCreating = false
            dismiss()
        }
    }
}

/// "Create chat": one full-width button at the bottom of the sheet, in thumb reach, at least 56 pt high, with its busy
/// state inside. While no computer is online it is off and one line says why.
struct CreateChatBar: View {
    static let height: CGFloat = 56

    let notice: String?
    let isBusy: Bool
    let isEnabled: Bool
    let action: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let notice {
                Label(notice, systemImage: "hourglass").font(.subheadline).foregroundStyle(.secondary)
                    .accessibilityIdentifier("new-chat-notice")
            }
            Button(action: action) {
                SpinnerBeside(isBusy: isBusy, size: .regular, spacing: 10) { Text("Create chat") }
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(FardeskButtonStyle(role: .primary, minHeight: Self.height))
            .disabled(!isEnabled)
            .opacity(isEnabled || isBusy ? 1 : 0.4)
            .accessibilityIdentifier("start-session-button")
        }
        .padding(.horizontal)
        .padding(.vertical, 10)
        .background(.bar)
    }
}
