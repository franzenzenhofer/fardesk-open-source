import Foundation

/// Which chats of the index one search covers. The main list searches every computer, stopped chats only while they
/// ended within `SearchIndex.stoppedWithin`; the Older chats screen of one computer searches that computer only, with
/// no window, because it lists every chat the computer knows.
public struct SearchScope: Equatable, Sendable {
    /// Only the chats of this computer; nil for every computer.
    public let machine: UUID?
    /// A stopped chat counts while it ended within this time; nil for every stopped chat.
    public let stoppedWithin: TimeInterval?

    public init(machine: UUID?, stoppedWithin: TimeInterval?) {
        self.machine = machine
        self.stoppedWithin = stoppedWithin
    }

    /// The main list: every computer, stopped chats of the last 30 days.
    public static let everything = SearchScope(machine: nil, stoppedWithin: SearchIndex.stoppedWithin)

    /// The Older chats screen of one computer: all its chats on the phone, however long ago they stopped.
    public static func olderChats(on machine: UUID) -> SearchScope {
        SearchScope(machine: machine, stoppedWithin: nil)
    }

    /// Whether a search at `now` covers `document`.
    func contains(_ document: SearchDocument, now: Date) -> Bool {
        if let machine, document.chat.machineID != machine { return false }
        guard let stoppedWithin, !document.state.isLive else { return true }
        return document.time >= now.addingTimeInterval(-stoppedWithin)
    }
}
