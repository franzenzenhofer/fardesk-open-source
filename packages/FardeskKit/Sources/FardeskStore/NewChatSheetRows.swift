import FardeskModels
import Foundation

/// The last choices made on one computer (#216): New, then Create chat is enough in the usual case.
public struct NewChatChoices: Codable, Equatable, Sendable {
    public var agentID: String?
    public var homeName: String?
    public var folder: String
    public var permissionMode: PermissionMode?

    public init(agentID: String? = nil, homeName: String? = nil, folder: String = "", permissionMode: PermissionMode? = nil) {
        self.agentID = agentID
        self.homeName = homeName
        self.folder = folder
        self.permissionMode = permissionMode
    }
}

/// The last choices per computer, kept on this device as one small JSON value.
public struct NewChatMemory: Codable, Equatable, Sendable {
    private var machines: [UUID: NewChatChoices] = [:]
    /// The computer of the last new chat: the sheet opens on it while it is online.
    public private(set) var lastMachine: UUID?

    public init() {}

    /// What was kept, or an empty memory when nothing (or something unreadable) was.
    public init(data: Data?) {
        self = data.flatMap { try? JSONDecoder().decode(Self.self, from: $0) } ?? Self()
    }

    public var data: Data { (try? JSONEncoder().encode(self)) ?? Data() }

    public func choices(for machine: UUID) -> NewChatChoices? { machines[machine] }

    /// The choices a chat was created with, for the next New chat on the same computer. `home` is the home the
    /// request named (nil while the computer has one).
    public mutating func remember(_ draft: NewSessionDraft, home: String?) {
        guard let machine = draft.machineID else { return }
        lastMachine = machine
        machines[machine] = NewChatChoices(agentID: draft.agentID, homeName: home, folder: draft.cwd, permissionMode: draft.permissionMode)
    }
}

/// Which rows the New chat sheet shows, top to bottom, and what is folded under Advanced (#216). A row is shown only
/// when there is something to choose; Folder is always there, Mode whenever the agent takes one. No row is a text to
/// write: the first message is typed in the chat.
public struct NewChatSheetRows: Equatable, Sendable {
    public enum Row: Equatable, Sendable {
        case agent, computer, home, folder, mode
    }

    public enum Advanced: Equatable, Sendable {
        case model, worktree, openOnComputer, name
    }

    public let rows: [Row]
    public let advanced: [Advanced]

    /// `homes` are the homes to ask about (`NewChatAgentChoice.homeChoices`, empty while there is one); `canOpenOnComputer`
    /// already says whether the machine and the agent take a terminal window.
    public init(machines: Int, agents: NewChatAgentChoice, pick: String?, homes: [String], models: [String], canOpenOnComputer: Bool) {
        let takes = agents.takes(pick)
        var rows: [Row] = []
        if agents.showsPicker { rows.append(.agent) }
        if machines > 1 { rows.append(.computer) }
        if homes.count > 1 { rows.append(.home) }
        rows.append(.folder)
        if takes.permissionMode { rows.append(.mode) }
        self.rows = rows
        var advanced: [Advanced] = []
        if agents.showsModels(pick), !models.isEmpty { advanced.append(.model) }
        if takes.worktree { advanced.append(.worktree) }
        if canOpenOnComputer { advanced.append(.openOnComputer) }
        advanced.append(.name)
        self.advanced = advanced
    }
}
