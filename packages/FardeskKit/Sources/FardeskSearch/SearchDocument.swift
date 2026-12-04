import FardeskModels
import FardeskStore
import Foundation

/// Where a search hit, best first: a hit in the name the owner gave ranks above one in the title, and so on.
/// The raw value is the column of the index and the rank.
public enum SearchField: Int, CaseIterable, Comparable, Sendable {
    case name, title, folder, summary, computer

    public static func < (lhs: SearchField, rhs: SearchField) -> Bool { lhs.rawValue < rhs.rawValue }
}

/// What a chat is doing, for the sections and the order inside them: needs you, then working, then your turn.
public enum SearchState: Int, Comparable, Sendable {
    case needsYou, working, yourTurn, stopped

    public init(_ badge: SessionBadge) {
        switch badge {
        case .needsYou: self = .needsYou
        // A dismissed wait at the computer still runs; it only needs nobody (#260).
        case .working, .background, .dismissed: self = .working
        case .yourTurn: self = .yourTurn
        case .stopped: self = .stopped
        }
    }

    public var isLive: Bool { self != .stopped }

    public static func < (lhs: SearchState, rhs: SearchState) -> Bool { lhs.rawValue < rhs.rawValue }
}

/// One chat as the index holds it: the text of every field, its state and its time (the newest first inside a rank;
/// for a stopped chat the time it stopped).
public struct SearchDocument: Equatable, Sendable {
    public let chat: SessionRef
    public let fields: [SearchField: String]
    public let state: SearchState
    public let time: Date

    public init(chat: SessionRef, fields: [SearchField: String], state: SearchState, time: Date) {
        self.chat = chat
        self.fields = fields
        self.state = state
        self.time = time
    }

    /// The document of one chat of the computer called `computer`.
    public init(session: SessionSummary, machineID: UUID, computer: String) {
        self.init(
            chat: SessionRef(machineID: machineID, sessionID: session.id),
            fields: [
                .name: session.label.name ?? "",
                .title: session.title,
                .folder: FolderLabel.shortened(session.cwd),
                .summary: session.summary,
                .computer: computer,
            ],
            state: SearchState(SessionBadge(session: session)),
            time: session.updatedAt
        )
    }
}

/// Everything on the phone that the search covers: the chats every computer lists (also the stopped ones its list
/// leaves out) and the chats of the Older chats lists that were read. The computer's own copy of a chat wins over an
/// older read; the coordinator's own chats are never searched. Nothing is fetched.
public enum SearchDocuments {
    public static func on(machines: [MachineState], browsed: [SessionRef: SessionSummary]) -> [SearchDocument] {
        var byChat: [SessionRef: SearchDocument] = [:]
        let names = Dictionary(machines.map { ($0.id, $0.shownName) }, uniquingKeysWith: { first, _ in first })
        for (ref, session) in browsed where !session.isCoordinatorSession {
            guard let computer = names[ref.machineID] else { continue }
            byChat[ref] = SearchDocument(session: session, machineID: ref.machineID, computer: computer)
        }
        for machine in machines {
            for session in machine.sessions where !session.isCoordinatorSession {
                let document = SearchDocument(session: session, machineID: machine.id, computer: machine.shownName)
                byChat[document.chat] = document
            }
        }
        return Array(byChat.values)
    }
}
