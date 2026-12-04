import FardeskModels
import Foundation

/// The "Older chats" screen of one machine: every session the machine knows (`scope=all`) that the main list does not
/// show, newest first. Pure, so the app and its tests read the same thing. Its search is the app's chat search
/// (FardeskSearch), limited to one machine.
public enum OlderChats {
    /// The sessions of `all` that are not in `listed`, never the coordinator's own, newest first.
    public static func older(all: [SessionSummary], listed: [SessionSummary]) -> [SessionSummary] {
        let shown = Set(listed.map(\.id))
        return all
            .filter { !shown.contains($0.id) && !$0.isCoordinatorSession }
            .sorted { $0.updatedAt != $1.updatedAt ? $0.updatedAt > $1.updatedAt : $0.id < $1.id }
    }

    /// The older chats of one machine: `all` (its last read) plus the stopped chats its list leaves out, which are
    /// there even before the first read; the machine's own copy of such a chat is the newer one.
    public static func older(all: [SessionSummary], machine: MachineState) -> [SessionSummary] {
        let cut = Set(machine.cutSessions.map(\.id))
        return older(all: all.filter { !cut.contains($0.id) } + machine.cutSessions, listed: machine.listedSessions)
    }
}
