import FardeskModels
import Foundation

extension AppModel {
    /// Reads every session one machine knows for the "Older chats" screen; nil when it does not answer. The sessions
    /// are remembered so a chat opened from there shows its screen like one of the main list.
    public func allSessions(on machineID: UUID) async -> [SessionSummary]? {
        guard let all = await perform(on: machineID, action: "read the older chats", origin: .background, { try await $0.allSessions() }) else { return nil }
        rememberBrowsed(all, on: machineID)
        return all
    }

    /// Replaces what the last read of one machine returned. A chat this app created keeps its summary when the read
    /// does not list it: a read that started before the chat existed, or a machine that lists an empty chat only after
    /// its first message, must not take the only summary the open chat has (its screen would say "Chat not found", #224).
    func rememberBrowsed(_ all: [SessionSummary], on machineID: UUID) {
        var kept = browsed.filter { $0.key.machineID != machineID || newChats[$0.key] != nil }
        for session in all { kept[SessionRef(machineID: machineID, sessionID: session.id)] = session }
        browsed = kept
    }

    /// What the last read of one machine returned, so the screen shows it in its first frame; nil before any read.
    public func browsedSessions(on machineID: UUID) -> [SessionSummary]? {
        let kept = browsed.filter { $0.key.machineID == machineID }
        return kept.isEmpty ? nil : Array(kept.values)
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

    /// The summary of a session: the machine's list first, then a chat found through "Older chats". The Coordinator's
    /// chat shows as stopped once its machine said it ended (`CoordinatorEnd`).
    public func sessionOrBrowsed(_ ref: SessionRef) -> SessionSummary? {
        let found = session(ref) ?? browsed[ref]
        guard coordinatorEndedSeenAt != nil, ref == coordinatorRef else { return found }
        return CoordinatorEnd.summary(found, endedSeenAt: coordinatorEndedSeenAt)
    }
}
