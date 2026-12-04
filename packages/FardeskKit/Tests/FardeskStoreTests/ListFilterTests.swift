import FardeskFixtures
import FardeskModels
import FardeskStore
import Foundation
import Testing

/// The list filter menu: All, then each agent with its homes below it (owner, 2026-11-25).
struct ListFilterTests {
    private func agent(_ id: String, _ name: String, homes: [String]) -> [String: any Sendable] {
        ["id": id, "displayName": name, "capabilities": [String](), "version": NSNull(), "homes": homes]
    }

    private func machine(_ name: String, homes: [String] = ["claude"], agents: [[String: any Sendable]]?) throws -> MachineState {
        var state = MachineState(endpoint: Fixtures.endpoint(name))
        var overrides: [String: any Sendable] = ["homes": homes]
        if let agents { overrides["agents"] = agents }
        state.apply(.hello(machine: try Fixtures.machine(overriding: overrides), sessions: []))
        return state
    }

    private func session(_ agent: String, home: String?) throws -> SessionSummary {
        try Fixtures.session("working", overriding: ["agent": agent, "home": home ?? NSNull()])
    }

    @Test func agentsAreMergedAcrossMachinesWithTheirHomesInOrderAndClaudeIsCalledClaudeCode() throws {
        let laptop = try machine("Laptop", agents: [agent("claude", "Claude", homes: ["claude", "claude-team"]), agent("codex", "Codex", homes: ["codex"])])
        let studio = try machine("Studio", agents: [agent("claude", "Claude", homes: ["claude", "claude-other"]), agent("pi", "Pi", homes: [])])
        let groups = ListFilters.groups(machines: [laptop, studio])
        #expect(groups.map(\.name) == ["Claude Code", "Codex", "Pi"])
        #expect(groups.map(\.homes) == [["claude", "claude-team", "claude-other"], ["codex"], []])
        #expect(ListFilters.isWorthShowing(groups))
    }

    @Test func anOlderDaemonWithoutAgentsCountsAsClaudeWithTheMachineHomes() throws {
        let old = try machine("Old", homes: ["claude", "claude-team"], agents: nil)
        let groups = ListFilters.groups(machines: [old])
        #expect(groups == [ListFilterGroup(agentID: "claude", name: "Claude Code", homes: ["claude", "claude-team"])])
        #expect(ListFilters.isWorthShowing(groups), "two homes are a choice")
        let single = ListFilters.groups(machines: [try machine("One", agents: [agent("claude", "Claude", homes: ["claude"])])])
        #expect(!ListFilters.isWorthShowing(single), "one agent with one home offers nothing to choose")
    }

    @Test func theFilterKeepsTheAgentOrOneHomeOfIt() throws {
        let sessions = [try session("claude", home: "claude"), try session("claude", home: "claude-team"), try session("codex", home: "claude")]
        #expect(ListFilters.filtered(sessions, by: nil).count == 3)
        #expect(ListFilters.filtered(sessions, by: .agent("claude")).count == 2)
        #expect(ListFilters.filtered(sessions, by: .agent("codex")).map(\.agentID) == ["codex"])
        let team = ListFilters.filtered(sessions, by: .home(agent: "claude", home: "claude-team"))
        #expect(team.map(\.home) == ["claude-team"])
        #expect(ListFilters.filtered(sessions, by: .home(agent: "claude", home: "claude")).count == 1, "a Codex chat in a home of the same name stays out")
    }

    @Test func aGroupOffersTheAgentFirstThenEachHome() {
        let group = ListFilterGroup(agentID: "claude", name: "Claude Code", homes: ["claude", "claude-team"])
        #expect(group.filters == [.agent("claude"), .home(agent: "claude", home: "claude"), .home(agent: "claude", home: "claude-team")])
    }

    /// The menu names every thing once: an agent with one home gets no home choices, the agent itself says it.
    @Test func onlyAnAgentWithSeveralHomesListsItsHomes() {
        #expect(ListFilterGroup(agentID: "claude", name: "Claude Code", homes: ["claude", "claude-team"]).hasSeveralHomes)
        #expect(!ListFilterGroup(agentID: "codex", name: "Codex", homes: ["codex"]).hasSeveralHomes)
        #expect(!ListFilterGroup(agentID: "pi", name: "Pi", homes: []).hasSeveralHomes)
    }

    /// The owner's picture of 2026-12-02: "Only chats that need you" was on, the count said some need him, and the list
    /// under it was empty. The count took every chat of a computer, the list only the listed ones under the chosen filter.
    @Test func theNeedsYouListShowsExactlyWhatTheCountCounts() throws {
        var state = MachineState(endpoint: Fixtures.endpoint("Studio"))
        let inOtherHome = try Fixtures.session("waitingPermission", overriding: ["id": "needs-1", "home": "claude-team"])
        let coordinator = try Fixtures.session("waitingPermission", overriding: ["id": "needs-2", "cwd": "/Users/dev/.local/state/fardesk/coordinator"])
        let takenOut = try Fixtures.session("waitingPermission", overriding: ["id": "needs-3"])
        let working = try Fixtures.session("working", overriding: ["id": "works"])
        state.apply(.hello(machine: try Fixtures.machine(), sessions: [inOtherHome, coordinator, takenOut, working]))
        state.removeFromListNow("needs-3")
        #expect(inOtherHome.needsYou && coordinator.isCoordinatorSession)
        // The count: every chat that needs the owner, but not one he just took out of the list.
        #expect(state.needsYouSessions.map(\.id).sorted() == ["needs-1", "needs-2"])
        // The list under "Only chats that need you": the same chats, whatever filter is chosen. The Coordinator's own
        // chat is not a row of its computer: it has its row at the end of the list, also under this scope.
        let anotherHome = ListFilter.home(agent: "claude", home: "claude")
        #expect(state.rows(by: anotherHome, scope: .needsYou).map(\.id) == ["needs-1"])
        #expect(state.rows(by: nil, scope: .needsYou).map(\.id) == ["needs-1"])
        #expect(state.coordinatorNeedsYou)
        // Without the scope the chosen filter holds as before.
        #expect(!state.rows(by: anotherHome, scope: .all).contains { $0.id == "needs-1" })
        #expect(state.rows(by: nil, scope: .all).map(\.id).sorted() == ["needs-1", "works"])
    }
}

/// #259: under a home or agent filter a computer without a matching chat stood as a bare header, and the list looked
/// broken. Its section now says in one short line that the filter hides its chats.
struct MachineSectionContentTests {
    private let groups = [
        ListFilterGroup(agentID: "claude", name: "Claude Code", homes: ["Personal", "Work"]),
        ListFilterGroup(agentID: "codex", name: "Codex", homes: ["codex"]),
    ]

    private func laptop(needsYou: Bool = false) throws -> MachineState {
        var state = MachineState(endpoint: Fixtures.endpoint("Laptop"))
        let chat = try Fixtures.session(needsYou ? "waitingPermission" : "working", overriding: ["id": "chat-1", "home": "Personal"])
        state.apply(.hello(machine: try Fixtures.machine(), sessions: [chat]))
        return state
    }

    @Test func aFilterThatHidesEveryChatOfAComputerSaysSoInOneLine() throws {
        let state = try laptop()
        let work = state.section(by: .home(agent: "claude", home: "Work"), scope: .all, groups: groups)
        #expect(work.isShown && work.rows.isEmpty)
        #expect(work.filterLine == "No chats in Work")
        let codex = state.section(by: .agent("codex"), scope: .all, groups: groups)
        #expect(codex.filterLine == "No Codex chats")
    }

    @Test func withoutAFilterOrWithMatchingChatsThereIsNoLine() throws {
        let state = try laptop()
        let all = state.section(by: nil, scope: .all, groups: groups)
        #expect(all.rows.map(\.id) == ["chat-1"] && all.filterLine == nil && all.isShown)
        let personal = state.section(by: .home(agent: "claude", home: "Personal"), scope: .all, groups: groups)
        #expect(personal.rows.map(\.id) == ["chat-1"] && personal.filterLine == nil)
        // A computer with no chats at all and no filter: nothing is hidden, so nothing is said (its header says the rest).
        let empty = MachineState(endpoint: Fixtures.endpoint("Empty")).section(by: nil, scope: .all, groups: groups)
        #expect(empty.isShown && empty.rows.isEmpty && empty.filterLine == nil)
    }

    /// The need-you scope of #257 is unchanged: a computer with no chat that needs the owner is left out, whatever the
    /// home filter says, and one with such a chat shows it.
    @Test func theNeedsYouScopeLeavesOutAComputerWithNothingToDo() throws {
        let quiet = try laptop().section(by: .home(agent: "claude", home: "Work"), scope: .needsYou, groups: groups)
        #expect(!quiet.isShown && quiet.filterLine == nil)
        let waiting = try laptop(needsYou: true).section(by: .home(agent: "claude", home: "Work"), scope: .needsYou, groups: groups)
        #expect(waiting.isShown && waiting.rows.map(\.id) == ["chat-1"] && waiting.filterLine == nil)
    }

    @Test func theFilterIsNamedAsTheMenuNamesIt() {
        #expect(ListFilters.name(of: nil, groups: groups) == "All")
        #expect(ListFilters.name(of: .agent("codex"), groups: groups) == "Codex")
        #expect(ListFilters.name(of: .agent("pi"), groups: groups) == "pi", "an agent the menu does not know keeps its id")
        #expect(ListFilters.name(of: .home(agent: "claude", home: "Work"), groups: groups) == "Work")
    }
}
