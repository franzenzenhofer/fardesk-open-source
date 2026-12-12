import FardeskModels
import Foundation

/// The badge the Coordinator row and the toolbar icon carry (round 9, row 1): the same badge as a chat row, shown
/// while the Coordinator has an answer (or a question) the owner has not seen, gone once its screen was open.
public enum CoordinatorUnread {
    /// `session`: the Coordinator's own session; `seenAt`: its update time when the screen was last open (nil = never).
    public static func badge(session: SessionSummary?, seenAt: Date?) -> SessionBadge? {
        guard let session else { return nil }
        let badge = SessionBadge(session: session)
        guard badge == .yourTurn || badge == .needsYou else { return nil }
        guard let seenAt else { return badge }
        return session.updatedAt > seenAt ? badge : nil
    }
}

extension AppModel {
    /// The Coordinator's own session on the hub machine, when it exists and the hub lists it.
    public var coordinatorSession: SessionSummary? {
        guard let ref = coordinatorRef else { return nil }
        return (try? state.machine(id: ref.machineID))?.sessions.first { $0.id == ref.sessionID }
    }

    /// The badge for the Coordinator row and toolbar icon; nil when nothing new waits there.
    public var coordinatorBadge: SessionBadge? {
        CoordinatorUnread.badge(session: coordinatorSession, seenAt: coordinatorSeenAt)
    }

    /// The Coordinator screen is open: everything it shows now has been seen.
    public func markCoordinatorSeen() {
        guard let updated = coordinatorSession?.updatedAt, updated != coordinatorSeenAt else { return }
        coordinatorSeenAt = updated
        do {
            try configuration.cache.saveCoordinatorSeen(updated)
        } catch {
            // The badge is right until the next launch, which may show it once more.
            report(error, area: "keep what the Coordinator showed")
        }
    }

    /// Whether a machine has chats beyond its list: a stopped chat the list leaves out, or one known from the last
    /// read of "Older chats" (the daemon's list has no count; `readOlderChatsIfUnknown` reads it once).
    public func hasOlderChats(on machine: MachineState) -> Bool {
        !OlderChats.older(all: browsedSessions(on: machine.id) ?? [], machine: machine).isEmpty
    }

    /// Reads a machine's chats once, in the background, so the list knows whether "Older chats" has anything.
    public func readOlderChatsIfUnknown(on machineID: UUID) async {
        guard browsedSessions(on: machineID) == nil else { return }
        _ = await allSessions(on: machineID)
    }
}
