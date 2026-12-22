import FardeskSearch
import FardeskStore
import SwiftUI

/// Mockup 01: large title, one section per machine; "New" floats at the bottom, "needs you" is a filter of the list.
struct SessionListView: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator

    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var clock = SharedClock()
    /// The row values of this list, kept across draws (round 12 row 6.3, #198); nothing in it is observed.
    @State private var rowValues = SessionRowValues()
    @AppStorage(ColourCoding.key) private var automaticColours = ColourCoding.defaultValue
    @AppStorage(DefaultPictureStyle.key) private var pictureStyle = DefaultPictureStyle.defaultValue
    @State private var homeFilter: ListFilter?
    @State private var scope = ListScope.all
    @Environment(\.searchFeed) private var searchFeed
    /// The search across all computers; made once from the model's feed. Its results lie over the list, so the list
    /// keeps its filter and its scroll place while a search is on.
    @State private var search: ChatSearch?

    /// What the field is: no field before this list made one, the search itself, or an index that did not open, which is
    /// said with a retry instead of a field that swallows typing (#534).
    private var searchField: SearchFieldState { .of(searchFeed, search) }

    /// The Claude homes to filter by; empty (no filter shown) while no machine has more than one home.
    private var filterGroups: [ListFilterGroup] { ListFilters.groups(machines: model.state.machines) }

    private var hasNoSessions: Bool { model.state.machines.allSatisfy { $0.listedSessions.isEmpty } }

    /// In the iPhone stack the list clears the selection when the screen is popped. With a detail
    /// column beside the list (iPad, Mac) a list update must not close the open session.
    private var selection: Binding<Route?> {
        Binding(
            get: { coordinator.route },
            set: { newValue in
                guard newValue != nil || sizeClass == .compact else { return }
                if newValue == .coordinator, coordinator.route != .coordinator { TapClock.start("coordinator.open") }
                if case .session = newValue, newValue != coordinator.route {
                    TapClock.start("session.open")
                    TapClock.start("session.rows")
                }
                coordinator.route = newValue
            }
        )
    }

    var body: some View {
        let _ = Breadcrumbs.mark("view SessionListView")
        ScrollViewReader { proxy in
        List(selection: selection) {
                if model.isDemo, !DebugFlags.storePictures { Section { DemoNoticeRow().selectionDisabled() } }
                if !DebugFlags.noHubRow {
                    if model.hubStatus != nil, model.hubBannerText != nil { Section { HubStatusRow() } }
                    if let banner = model.connectivityBanner {
                        Section { ConnectivityBannerView(banner: banner) }
                    }
                }
                ListNoticeSection()
                if model.showsUpdateLine { Section { UpdateLine() } }
                if let text = NeedsYouLabel.text(count: model.needsYou.count) {
                    Section { NeedsYouFilterRow(text: text, scope: $scope).selectionDisabled() }
                }
                if !model.state.machines.isEmpty {
                    Section {
                        MachineTableOfContents(machines: model.state.machines) { jump(to: $0, proxy) }
                    }
                }
                if model.hasUnpairedPeers { Section { UnpairedPeersCard() } }
                if hasNoSessions, model.state.machines.isEmpty, !model.isHubMode {
                    NoComputerView()
                } else if hasNoSessions, model.state.machines.contains(where: { $0.connection == .connecting }) || model.state.machines.isEmpty {
                    WaitingRows()
                } else if hasNoSessions {
                    ContentUnavailableView("No chats", systemImage: "terminal")
                        .listRowBackground(Color.clear)
                        .selectionDisabled()
                }
                ForEach(model.state.machines) { machine in
                    MachineSection(machine: machine, rowValues: rowValues, homeFilter: homeFilter, filterGroups: filterGroups, scope: scope)
                }
                // The Coordinator has its button in the header; the row stays reachable at the end of the list (owner,
                // 2026-11-25: "move it to the end of the page"), and is gone while no machine reports the Coordinator
                // (there is always one, owner 2026-12-02: on the hub, or on the computer without a hub).
                // Under "Only chats that need you" it shows when the Coordinator's own chat is one of them.
                if model.coordinatorEnabled, scope == .all || model.state.machines.contains(where: \.coordinatorNeedsYou) {
                    Section { CoordinatorRow() }
                }
            }
        .machineListStyle()
            .environment(\.selectedChat, coordinator.route?.selectedChat)
        // A row that leaves, comes back or moves does so in sight: an action on a row is seen to happen.
        .animation(Motion.state, value: model.listedRowChanges)
        // The connectivity banner comes and goes as a section of the list (its timing: `ConnectivityBannerClock`).
        .animation(Motion.state, value: model.connectivityBanner)
        // So does the list's notice (`NoticeRow`, its time: `NoticeClock`).
        .animation(Motion.state, value: model.notices[.list]?.id)
        .navigationTitle("Fardesk")
        #if os(iOS)
        .navigationBarTitleDisplayMode(DebugFlags.inlineTitle ? .inline : .automatic)
        #endif
        .toolbar {
            if !DebugFlags.noToolbar {
                // ONE item on purpose: several items let the system slide some into a "..." menu on a narrow screen.
                ToolbarItem(placement: .primaryAction) {
                    ListHeaderButtons(filterGroups: filterGroups, homeFilter: $homeFilter)
                }
            }
        }
        // The system search field in the navigation bar's drawer: it hides as the list scrolls, a pull back to the top
        // shows it, and a further pull reloads (the refresh below). No pull gesture of our own (round 13, decision 6).
        .chatSearchField(searchField, place: .drawer)
        .refreshable { await model.refresh() }
        .overlay { if let search { ChatSearchResults(search: search, selection: selection, rowValues: rowValues) } }
        .safeAreaInset(edge: .bottom) { NewSessionButton() }
        .environment(clock)
        .environment(\.rowLook, SessionRowLook(automaticColours: automaticColours, pictureStyle: pictureStyle))
        .task { await clock.run() }
        .onAppear { if search == nil { search = searchFeed?.makeSearch() } }
        .onAppear { if !hasNoSessions { TapClock.finish("launch.list", model: model) } }
        .onChange(of: hasNoSessions) { _, empty in if !empty { TapClock.finish("launch.list", model: model) } }
        .onChange(of: model.needsYou.isEmpty) { _, none in if none { scope = .all } }
        .onChange(of: coordinator.route) { _, route in if route == .coordinator { model.markCoordinatorSeen() } }
        .onChange(of: model.coordinatorSession?.updatedAt) { _, _ in
            if coordinator.route == .coordinator { model.markCoordinatorSeen() }
        }
        .onChange(of: filterGroups) { _, groups in
            if let chosen = homeFilter, !groups.flatMap(\.filters).contains(chosen) { homeFilter = nil }
        }
        }
    }

    /// A List cannot scroll to a section header: the jump goes to the machine's first row, a little below the top so its
    /// header stays in sight; a machine without rows jumps to the last row before its section, put at the top, so its
    /// header (with the reason it is offline) follows right below (`ChipJump`).
    private func jump(to machineID: UUID, _ proxy: ScrollViewProxy) {
        let sections = model.state.machines.map { ChipJump.Section(id: $0.id, rows: $0.listedSessions.map(\.id)) }
        withAnimation(Motion.state) {
            switch ChipJump.target(for: machineID, in: sections) {
            case .row(let id, let atTop): proxy.scrollTo(id, anchor: atTop ? .top : UnitPoint(x: 0.5, y: 0.12))
            case .header: proxy.scrollTo(MachineAnchor.id(machineID), anchor: .top)
            }
        }
    }
}

extension View {
    /// Mockup 01: inset-grouped cards on the iPhone; the sidebar style next to a detail column.
    func machineListStyle() -> some View { modifier(MachineListStyle()) }
}

private struct MachineListStyle: ViewModifier {
    @Environment(\.horizontalSizeClass) private var sizeClass

    @ViewBuilder
    func body(content: Content) -> some View {
        #if os(iOS)
        if sizeClass == .compact {
            content.listStyle(.insetGrouped)
        } else {
            content.listStyle(.sidebar)
        }
        #else
        content.listStyle(.sidebar)
        #endif
    }
}

/// The floating "New" button at the bottom right of the list (owner, 2026-11-25: "a plus New at the bottom, not in the header").
private struct NewSessionButton: View {
    @Environment(SessionCoordinator.self) private var coordinator

    var body: some View {
        HStack {
            Spacer()
            Button("New", systemImage: "plus") {
                TapClock.start("newsession.open")
                coordinator.showsNewSession = true
            }
            .accessibilityIdentifier("new-session-button")
            .buttonStyle(.fardeskFloating)
            .disabledInDemo(.newSession)
        }
        // The style's own reach is part of the margin: the capsule keeps its place at the edge of the screen.
        .padding(.horizontal, 16 - FloatingButtonStyle.reach)
        // The strip New floats in takes a tap that misses New: it never reaches the chat row behind the strip. A layer of its
        // own, hidden from accessibility: with a tap handler on the row itself, New was reported as wide as the whole strip.
        .background {
            Color.clear.contentShape(.rect).onTapGesture {}.accessibilityHidden(true)
        }
    }
}

/// "N need you" at the top of the list:a tap shows only the chats that need the owner, a second tap (or All) shows every chat.
private struct NeedsYouFilterRow: View {
    let text: String
    @Binding var scope: ListScope

    var body: some View {
        HStack {
            switch scope {
            case .all:
                Button(text, systemImage: "exclamationmark.circle") { scope = .needsYou }
                    .foregroundStyle(StateColor.needsYou)
            case .needsYou:
                Text("Only chats that need you").foregroundStyle(StateColor.needsYou)
                Spacer(minLength: 8)
                Button("All") { scope = .all }.foregroundStyle(.primary).underline()
            }
        }
        .buttonStyle(.borderless)
        .font(.body.weight(.semibold))
        .frame(minHeight: Metrics.touchTarget)
        .accessibilityIdentifier("needs-you-filter")
    }
}
