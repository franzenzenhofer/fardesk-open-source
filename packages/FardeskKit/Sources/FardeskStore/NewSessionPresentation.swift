import FardeskModels
import Foundation

/// The choices of the New chat sheet the owner can make by hand. A choice made by hand is never replaced by an
/// automatic one (the last choices of the computer, the first folder of its list).
public enum NewChatChoice: String, Codable, Sendable, Hashable {
    case agent, home, folder, mode
}

/// What the user picked in the New chat sheet. Choices only (#216): the first message is typed in the chat.
public struct NewSessionDraft: Equatable, Sendable {
    public var machineID: UUID?
    /// The machine whose folders the folder choice came from; nil while none was shown. A folder is a path on one
    /// computer only: the same path on another one may not exist (#238).
    public private(set) var folderMachineID: UUID?
    public var folder = ""
    public var customFolder = ""
    public var showsOtherFolder = false
    public var usesWorktree = false
    public var modelName: String?
    /// The Claude home the session starts in; only used while the machine has several (see HomeTag.newSessionChoices).
    public var homeName: String?
    public var permissionMode = PermissionMode.bypassPermissions
    /// The agent the user picked (`NewChatAgentChoice`); nil = the machine's default agent.
    public var agentID: String?
    /// The optional name under Advanced; empty = the chat keeps its title.
    public var name = ""
    /// The choices made by hand in this sheet.
    public private(set) var handPicked: Set<NewChatChoice> = []

    public init() {}

    /// "Start fresh" on a stopped chat: the same computer, folder, Claude home, agent, mode and model.
    public static func startingFresh(from session: SessionSummary, on machineID: UUID) -> NewSessionDraft {
        var draft = NewSessionDraft()
        draft.machineID = machineID
        draft.folderMachineID = machineID
        draft.showsOtherFolder = true
        draft.customFolder = session.cwd
        draft.homeName = session.home
        draft.agentID = session.agentID
        draft.modelName = session.model
        draft.permissionMode = session.permissionMode ?? .default
        return draft
    }

    /// The sheet filled in from a request when nothing else is known of it (a chat created without the sheet).
    public static func from(_ request: NewSessionRequest, on machineID: UUID) -> NewSessionDraft {
        var draft = NewSessionDraft()
        draft.machineID = machineID
        draft.folderMachineID = machineID
        draft.showsOtherFolder = true
        draft.customFolder = request.cwd
        draft.homeName = request.home
        draft.agentID = request.agent
        draft.modelName = request.model
        draft.usesWorktree = request.worktree
        draft.permissionMode = request.permissionMode ?? .default
        return draft
    }

    /// A machine that refuses bypassPermissions cannot be asked for it: the draft falls back to "Ask".
    public mutating func keepModeAllowed(on machine: OnlineMachine?) {
        if machine?.allowBypass == false, permissionMode == .bypassPermissions { permissionMode = .default }
    }

    /// The typed path while "Other..." is open, otherwise the picked recent folder.
    public var cwd: String { showsOtherFolder ? customFolder : folder }

    /// Create chat is enabled: a machine and a folder of that machine. No first message is needed here.
    public var canCreate: Bool { machineID != nil && !cwd.isEmpty && folderFitsMachine }

    /// The agent switches by hand: what only the old agent's machine lists (its models) is forgotten.
    public mutating func choose(agent id: String) {
        handPicked.insert(.agent)
        guard id != agentID else { return }
        agentID = id
        modelName = nil
    }

    public mutating func choose(home: String?) {
        handPicked.insert(.home)
        homeName = home
    }

    public mutating func choose(mode: PermissionMode) {
        handPicked.insert(.mode)
        permissionMode = mode
    }

    public mutating func pick(folder path: String) {
        handPicked.insert(.folder)
        folder = path
        showsOtherFolder = false
    }

    /// The path typed under "Other...".
    public mutating func type(folder path: String) {
        handPicked.insert(.folder)
        customFolder = path
    }

    /// The home to ask for: the pick while it is one of `choices`, else the first choice; nil when there is nothing to choose.
    public func home(among choices: [String]) -> String? {
        guard let first = choices.first else { return nil }
        return homeName.flatMap { choices.contains($0) ? $0 : nil } ?? first
    }

    /// The request the sheet sends; it names a home only when the machine has several, and asks for a visible
    /// terminal only when `inTerminal` (the machine announces "open-terminal" and the box is ticked).
    /// The chosen agent is named only when the machine offers a choice (or its one startable agent is not its default),
    /// and it gets only what it takes: no permission mode and no terminal for Codex or pi. Never a first message.
    public func request(homeChoices: [String], inTerminal: Bool = false, agents: NewChatAgentChoice = .unasked) -> NewSessionRequest {
        let takes = agents.takes(agentID)
        return NewSessionRequest(
            cwd: cwd, prompt: nil, worktree: takes.worktree && usesWorktree, model: agents.showsModels(agentID) ? modelName : nil,
            permissionMode: takes.permissionMode ? permissionMode : nil, home: home(among: homeChoices),
            terminal: inTerminal && takes.terminal ? true : nil, agent: agents.requestedAgentID(agentID))
    }

    /// The machine's recent folders arrived: the first becomes the folder only while none is chosen. A folder the user
    /// picked, one restored from the last chat, or the one a "Start fresh" preset typed under "Other..." stays.
    public mutating func adopt(firstFolder: String) {
        guard folder.isEmpty, !showsOtherFolder else { return }
        folder = firstFolder
    }

    /// The folder list of `machine` arrived (the cached one or a fresh answer). It counts only while that machine is
    /// the chosen one: an answer that comes back after the machine was switched is dropped (false), so the sheet never
    /// shows or picks a folder of another computer (#238).
    @discardableResult
    public mutating func adopt(folders: [String], of machine: UUID) -> Bool {
        guard machine == machineID else { return false }
        follow(remembered: nil)
        adopt(firstFolder: folders.first ?? "")
        return true
    }

    /// The chosen machine's choices are the ones on screen now: a folder, agent or home picked for another machine is
    /// not carried over (#238), the last choices made on this machine come back instead. The mode is no machine's own:
    /// a mode picked by hand stays.
    public mutating func follow(remembered: NewChatChoices?) {
        guard let machineID, folderMachineID != machineID else { return }
        if folderMachineID != nil { resetForMachine(firstFolder: "") }
        folderMachineID = machineID
        handPicked.subtract([.agent, .home, .folder])
        if let remembered { restore(remembered) }
    }

    /// The last choices of this machine, except where the owner already chose by hand.
    public mutating func restore(_ choices: NewChatChoices) {
        if !handPicked.contains(.agent), let agent = choices.agentID { agentID = agent }
        if !handPicked.contains(.home), let home = choices.homeName { homeName = home }
        if !handPicked.contains(.mode), let mode = choices.permissionMode { permissionMode = mode }
        if !handPicked.contains(.folder), !choices.folder.isEmpty {
            folder = choices.folder
            showsOtherFolder = false
        }
    }

    /// The folder on screen belongs to the chosen machine (or no machine was chosen yet).
    public var folderFitsMachine: Bool { folderMachineID == nil || folderMachineID == machineID }

    /// A new machine brings its own folders and models: forget the old picks.
    public mutating func resetForMachine(firstFolder: String) {
        folder = firstFolder
        customFolder = ""
        showsOtherFolder = false
        modelName = nil
        homeName = nil
        agentID = nil
    }
}

public enum NewSessionPresentation {
    /// The machine the sheet selects: the one already chosen while it is ready, else the first ready one. Ready means
    /// `AppModel.onlineMachines`: connected and its hello (models, homes, switches) received; a machine that is
    /// connecting, offline or logged out is not listed, so it can neither be shown nor stay selected.
    public static func defaultMachine(current: UUID?, online: [UUID]) -> UUID? {
        if let current, online.contains(current) { return current }
        return online.first
    }

    /// The modes the sheet offers for a machine: bypassPermissions only while that machine allows it.
    public static func permissionModes(for machine: OnlineMachine?) -> [PermissionMode] {
        machine?.allowBypass == false ? PermissionMode.pickable.filter { $0 != .bypassPermissions } : PermissionMode.pickable
    }

    /// Why Create chat cannot work yet, in words; nil when a machine is online.
    public static func noMachineNotice(onlineCount: Int, hubStatus: HubStatus?) -> String? {
        guard onlineCount == 0 else { return nil }
        switch hubStatus {
        case .unreachable?: return "No machine online. The hub does not answer. Retrying..."
        case .connecting?, .reachable?, .standIn?: return "No machine online yet. Connecting to the hub..."
        case nil: return "No machine online yet. Connecting..."
        }
    }

    /// The folders the Folder row offers: the picked one first when the list does not have it (restored from the last
    /// chat), then the computer's list, at most `limit`.
    public static func folderChoices(recent: [String], picked: String, limit: Int = 8) -> [String] {
        let list = Array(recent.prefix(limit))
        guard !picked.isEmpty, !list.contains(picked) else { return list }
        return [picked] + list.prefix(limit - 1)
    }

    /// The footer of Advanced.
    public static let advancedFooter = "Open on the computer also shows the chat in a terminal there. New worktree: the chat gets its own copy of the folder."
}
