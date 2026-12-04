import FardeskFixtures
import FardeskModels
import FardeskStore
import Foundation
import Testing

struct NewChatAgentChoiceTests {
    private static let claude = AgentInfo(id: "claude", displayName: "Claude Code", capabilities: ["list", "start"], homes: ["team", "private"])
    private static let codex = AgentInfo(id: "codex", displayName: "Codex", capabilities: ["list", "start"], homes: ["main"])
    private static let pi = AgentInfo(id: "pi", displayName: "Pi", capabilities: ["list"])

    private func draft() -> NewSessionDraft {
        var draft = NewSessionDraft()
        draft.machineID = UUID()
        draft.pick(folder: "/work/app")
        return draft
    }

    @Test func oneAgentAsksNothingAndSendsNoAgent() {
        let choice = NewChatAgentChoice(agents: [Self.claude])
        #expect(!choice.isAsked)
        #expect(draft().request(homeChoices: [], agents: choice).agent == nil)
    }

    @Test func claudeAndCodexAskWithClaudePreselected() {
        let choice = NewChatAgentChoice(agents: [Self.claude, Self.codex])
        #expect(choice.isAsked)
        #expect(choice.options.map(\.displayName) == ["Claude Code", "Codex"])
        #expect(choice.selected(nil)?.id == "claude")
        #expect(draft().request(homeChoices: [], agents: choice).agent == "claude")
    }

    @Test func choosingCodexSendsItAndAsksForNoFirstMessage() {
        let choice = NewChatAgentChoice(agents: [Self.claude, Self.codex])
        var chosen = draft()
        chosen.choose(agent: "codex")
        #expect(!choice.takes("codex").startEmpty, "Codex has no empty start: its chat is created with the first message")
        #expect(chosen.canCreate, "the sheet creates it all the same, no prompt in the sheet (#216)")
        let request = chosen.request(homeChoices: [], inTerminal: true, agents: choice)
        #expect(request.agent == "codex" && request.permissionMode == nil && request.terminal == nil)
        #expect(request.prompt == nil)
        #expect(request.startingWith(firstMessage: "Fix it").prompt == "Fix it")
        #expect(choice.takes(nil).startEmpty, "Claude keeps the empty start")
    }

    @Test func anAgentWithoutStartIsNotOffered() {
        let choice = NewChatAgentChoice(agents: [Self.claude, Self.pi])
        #expect(choice.startable.map(\.id) == ["claude"])
        #expect(!choice.isAsked)
        #expect(draft().request(homeChoices: [], agents: choice).agent == nil)
    }

    @Test func anOlderDaemonGetsTheRequestItAlwaysGot() throws {
        let choice = NewChatAgentChoice(agents: nil)
        #expect(!choice.isAsked && choice.selected(nil) == nil)
        let request = draft().request(homeChoices: [], inTerminal: true, agents: choice)
        #expect(request == draft().request(homeChoices: [], inTerminal: true))
        #expect(request.agent == nil && request.permissionMode == .bypassPermissions && request.terminal == true)
        #expect(!String(decoding: try JSONEncoder().encode(request), as: UTF8.self).contains("agent"))
    }

    @Test func aHubWithoutTheFeatureAsksNothing() {
        let choice = NewChatAgentChoice(agents: [Self.claude, Self.codex], hubAllows: false)
        #expect(!choice.isAsked && choice.selected(nil) == nil)
        #expect(draft().request(homeChoices: [], agents: choice).agent == nil)
    }

    @Test func startFreshFromACodexChatPreselectsCodex() throws {
        let choice = NewChatAgentChoice(agents: [Self.claude, Self.codex])
        let session = try Fixtures.session("working", overriding: ["agent": "codex", "cwd": "/work/app"])
        let fresh = NewSessionDraft.startingFresh(from: session, on: UUID())
        #expect(choice.selected(fresh.agentID)?.id == "codex")
        #expect(!choice.takes(fresh.agentID).startEmpty)
    }

    @Test func aPickThatCannotStartFallsBackToTheDefault() {
        let choice = NewChatAgentChoice(agents: [Self.claude, Self.pi])
        #expect(choice.selected("pi")?.id == "claude")
    }

    @Test func switchingTheAgentForgetsTheModelAndTheMachineForgetsTheAgent() {
        var chosen = draft()
        chosen.modelName = "opus"
        chosen.choose(agent: "codex")
        #expect(chosen.agentID == "codex" && chosen.modelName == nil)
        chosen.resetForMachine(firstFolder: "/x")
        #expect(chosen.agentID == nil)
    }

    @Test func homesAndModelsFollowTheChosenAgent() {
        let choice = NewChatAgentChoice(agents: [Self.claude, Self.codex])
        #expect(choice.homeChoices("claude", machineHomes: ["team", "private"]) == ["team", "private"])
        #expect(choice.homeChoices("codex", machineHomes: ["team", "private"]).isEmpty, "Codex has one home")
        #expect(choice.showsModels(nil) && !choice.showsModels("codex"))
    }

    /// Daemon 4.38.0 names an agent whose program it cannot find (`agents[].unavailable`) and takes its start away. The
    /// picker shows it greyed with the reason, also when only one agent is left to start; the request stays as before.
    @Test func anAgentWhoseProgramIsMissingIsShownWithItsReasonAndNeverStarted() throws {
        let reason = "pi was not found on this computer"
        let missingPi = AgentInfo(id: "pi", displayName: "Pi", capabilities: ["list"], unavailable: reason)
        let choice = NewChatAgentChoice(agents: [Self.claude, missingPi])
        #expect(choice.missing.map(\.id) == ["pi"] && choice.missing.map(\.name) == ["Pi"] && choice.missing.map(\.reason) == [reason])
        #expect(!choice.isAsked && choice.showsPicker, "the row shows, so the owner sees why Pi is not there")
        #expect(choice.options.map(\.id) == ["claude"] && choice.selected("pi")?.id == "claude", "a missing agent is never picked")
        #expect(draft().request(homeChoices: [], agents: choice).agent == nil, "the request of a single agent, as before")
        let rows = NewChatSheetRows(machines: 1, agents: choice, pick: nil, homes: [], models: [], canOpenOnComputer: false)
        #expect(rows.rows.contains(.agent))
    }

    @Test func anOlderDaemonNamesNoMissingAgentAndNothingChanges() throws {
        let older = NewChatAgentChoice(agents: [Self.claude, Self.pi])
        #expect(older.missing.isEmpty && !older.showsPicker)
        let json = #"{"id":"pi","displayName":"Pi","capabilities":["list"],"version":null,"homes":[],"unavailable":""}"#
        let empty = try FardeskJSON.makeDecoder().decode(AgentInfo.self, from: Data(json.utf8))
        #expect(empty.unavailable == nil, "an empty reason counts as none")
        let none = NewChatAgentChoice(agents: [Self.claude, empty])
        #expect(none.missing.isEmpty && !none.showsPicker)
        let roundTrip = try FardeskJSON.makeDecoder().decode(
            AgentInfo.self, from: FardeskJSON.makeEncoder().encode(AgentInfo(id: "pi", displayName: "Pi", capabilities: [], unavailable: "gone")))
        #expect(roundTrip.unavailable == "gone")
    }
}
