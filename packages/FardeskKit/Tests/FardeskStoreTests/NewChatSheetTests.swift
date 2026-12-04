import FardeskModels
import FardeskStore
import Foundation
import Testing

/// #216: the New chat sheet holds choices only, one row per choice, in the order Agent, Computer, Home, Folder, Mode,
/// with model, worktree, open on the computer and name folded under Advanced; the last choices per computer come back.
struct NewChatSheetTests {
    private static let claude = AgentInfo(id: "claude", displayName: "Claude", capabilities: ["list", "start"], homes: ["Personal", "Work"])
    private static let codex = AgentInfo(id: "codex", displayName: "Codex", capabilities: ["list", "start"], homes: ["Personal"])
    private static let pi = AgentInfo(id: "pi", displayName: "Pi", capabilities: ["list", "start"])
    private static let three = NewChatAgentChoice(agents: [claude, codex, pi])
    private static let models = ["opus", "sonnet"]

    private func rows(_ agents: NewChatAgentChoice, pick: String?, machines: Int = 2, canOpen: Bool = true) -> NewChatSheetRows {
        let homes = agents.homeChoices(pick, machineHomes: ["Personal", "Work"])
        return NewChatSheetRows(
            machines: machines, agents: agents, pick: pick, homes: homes, models: Self.models,
            canOpenOnComputer: canOpen && agents.takes(pick).terminal)
    }

    @Test func claudeInTheWorstCaseShowsEveryRowInOrderAndFoldsTheRest() {
        let sheet = rows(Self.three, pick: "claude")
        #expect(sheet.rows == [.agent, .computer, .home, .folder, .mode])
        #expect(sheet.advanced == [.model, .worktree, .openOnComputer, .name])
    }

    @Test func codexAndPiShowNoModeNoModelAndNoTerminal() {
        let codex = rows(Self.three, pick: "codex")
        #expect(codex.rows == [.agent, .computer, .folder], "Codex has one home and takes no mode")
        #expect(codex.advanced == [.worktree, .name])
        let pi = rows(Self.three, pick: "pi")
        #expect(pi.rows == [.agent, .computer, .folder])
        #expect(pi.advanced == [.worktree, .name])
    }

    @Test func anOlderDaemonOnOneComputerShowsFolderAndModeOnly() {
        let sheet = NewChatSheetRows(machines: 1, agents: .unasked, pick: nil, homes: [], models: [], canOpenOnComputer: false)
        #expect(sheet.rows == [.folder, .mode])
        #expect(sheet.advanced == [.worktree, .name])
    }

    @Test func noAgentAndNoComputerIsEverAskedForAFirstMessage() {
        for pick in ["claude", "codex", "pi"] {
            for agents in [Self.three, NewChatAgentChoice.unasked] {
                var draft = NewSessionDraft()
                draft.machineID = UUID()
                draft.pick(folder: "/work/app")
                draft.choose(agent: pick)
                #expect(draft.canCreate)
                #expect(draft.request(homeChoices: [], agents: agents).prompt == nil, "\(pick)")
            }
        }
    }

    // MARK: The last choices per computer

    private func remembered(on machine: UUID, agent: String = "codex", folder: String = "/work/last", mode: PermissionMode = .plan) -> NewChatMemory {
        var draft = NewSessionDraft()
        draft.machineID = machine
        draft.pick(folder: folder)
        draft.choose(agent: agent)
        draft.choose(mode: mode)
        var memory = NewChatMemory()
        memory.remember(draft, home: "Work")
        return memory
    }

    @Test func theLastChoicesOfAComputerComeBackWhenTheSheetOpens() {
        let studio = UUID()
        let memory = NewChatMemory(data: remembered(on: studio).data)
        #expect(memory.lastMachine == studio, "the sheet opens on the computer of the last new chat")
        var draft = NewSessionDraft()
        draft.machineID = studio
        draft.follow(remembered: memory.choices(for: studio))
        #expect(draft.agentID == "codex" && draft.homeName == "Work" && draft.cwd == "/work/last" && draft.permissionMode == .plan)
        draft.adopt(folders: ["/work/first"], of: studio)
        #expect(draft.cwd == "/work/last", "the list arriving does not move the restored folder")
        #expect(draft.canCreate, "New, then Create chat is enough")
    }

    @Test func aChoiceMadeByHandIsNeverReplacedByAnAutomaticOne() throws {
        let studio = UUID(), laptop = UUID()
        var memory = remembered(on: studio)
        memory.remember({ var other = NewSessionDraft(); other.machineID = laptop; other.pick(folder: "/home/dev/app"); return other }(), home: nil)
        var draft = NewSessionDraft()
        draft.machineID = studio
        draft.choose(mode: .acceptEdits)
        draft.follow(remembered: memory.choices(for: studio))
        #expect(draft.permissionMode == .acceptEdits, "the mode picked by hand stays")
        #expect(draft.agentID == "codex", "what was not picked by hand comes back")
        draft.choose(agent: "pi")
        draft.restore(try #require(memory.choices(for: studio)))
        #expect(draft.agentID == "pi")
        draft.machineID = laptop
        draft.follow(remembered: memory.choices(for: laptop))
        #expect(draft.cwd == "/home/dev/app" && draft.agentID == nil, "another computer brings its own choices")
        #expect(draft.permissionMode == .acceptEdits, "the mode is no computer's own")
    }

    @Test func aPresetOfStartFreshOrChangeSomethingIsNotOverwrittenByTheMemory() throws {
        let studio = UUID()
        let request = NewSessionRequest(cwd: "/work/app", prompt: nil, worktree: true, model: "opus", permissionMode: .auto, agent: "pi")
        var draft = NewSessionDraft.from(request, on: studio)
        draft.follow(remembered: remembered(on: studio).choices(for: studio))
        #expect(draft.cwd == "/work/app" && draft.agentID == "pi" && draft.permissionMode == .auto && draft.usesWorktree)
    }

    @Test func anUnreadableMemoryIsAnEmptyOne() {
        #expect(NewChatMemory(data: Data("not json".utf8)) == NewChatMemory())
        #expect(NewChatMemory(data: nil).choices(for: UUID()) == nil)
    }

    @Test func theFolderRowOffersTheRestoredFolderFirstWhenTheListLacksIt() {
        let recent = (1...9).map { "/work/\($0)" }
        #expect(NewSessionPresentation.folderChoices(recent: recent, picked: "/work/2") == Array(recent.prefix(8)))
        let offered = NewSessionPresentation.folderChoices(recent: recent, picked: "/elsewhere")
        #expect(offered.first == "/elsewhere" && offered.count == 8)
        #expect(NewSessionPresentation.folderChoices(recent: [], picked: "") == [])
    }
}
