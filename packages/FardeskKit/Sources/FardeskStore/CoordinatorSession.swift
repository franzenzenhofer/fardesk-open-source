import FardeskModels
import Foundation

extension SessionSummary {
    /// The daemon runs its coordinator in `<stateDir>/coordinator`, stateDir `~/.local/state/fardesk` by default.
    static let coordinatorFolderSuffix = "/fardesk/coordinator"

    /// The Coordinator's chat, or a session an older daemon's Coordinator ran: the first row of the list, never a chat of
    /// its computer.
    public var isCoordinatorSession: Bool { id == Self.coordinatorID || cwd.hasSuffix(Self.coordinatorFolderSuffix) }

    /// The Coordinator's one long chat with a memory. An older computer has none: its Coordinator is a session with the
    /// actions of every other one.
    public var isCoordinatorChat: Bool { id == Self.coordinatorID }

    /// The Coordinator's chat before its computer has one: idle, with nothing said.
    static func emptyCoordinator(at now: Date) -> SessionSummary {
        newChat(id: coordinatorID, request: NewSessionRequest(cwd: coordinatorFolderSuffix, prompt: nil, worktree: false, model: nil), at: now)
    }
}
