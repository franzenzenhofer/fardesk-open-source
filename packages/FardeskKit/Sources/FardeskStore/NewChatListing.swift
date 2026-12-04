import FardeskModels
import Foundation

/// A chat this app created that its computer does not list yet, as the session list shows it (owner, 2026-12-01: "the
/// new chats must show up!"). The list row is the usual row, fed from this: while the chat starts, while its first
/// message waits for the computer, and once its start failed, until the owner closes it or tries again. A chat that was
/// created leaves it: from then on the computer's own list has the chat.
public struct NewChatListing: Equatable, Sendable {
    public let summary: SessionSummary
    /// "Starting on Studio · Add a footer", "Waiting for Studio · ...", "Could not start · ...".
    public let preview: String
    /// The start failed: the row needs the owner (Try again, or Close).
    public let failed: Bool

    public static let couldNotStart = "Could not start"

    /// nil for a chat the list does not show from here: created, or empty and waiting for its first message.
    public init?(state: NewChatState, summary: SessionSummary, machine: String, firstMessage: String?) {
        let words: String
        let first = firstMessage.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
        switch state {
        case .creating: words = PendingMessage.startingChat(on: machine)
        case .failed: words = Self.couldNotStart
        case .waitingForFirstMessage where first != nil: words = "Waiting for \(machine)"
        case .waitingForFirstMessage, .created: return nil
        }
        self.summary = summary
        preview = SessionRowModel.preview([words] + [first].compactMap { $0 })
        if case .failed = state { failed = true } else { failed = false }
    }
}

extension AppModel {
    /// Puts the new chats this app is starting into the list of their computer (`MachineState.newChats`). Runs after
    /// every change of `newChats` and of the outbox (the first message), and writes the state only when a list changes.
    func listNewChats() {
        var listings: [UUID: [String: NewChatListing]] = [:]
        for (ref, chat) in newChats where chat != .created {
            guard let summary = browsed[ref] else { continue }
            let first = outbox.pending(for: ref).first?.text
            guard let listing = NewChatListing(state: chat, summary: summary, machine: machineName(ref.machineID), firstMessage: first) else { continue }
            listings[ref.machineID, default: [:]][ref.sessionID] = listing
        }
        for machine in state.machines where machine.newChats != listings[machine.id] ?? [:] {
            try? state.act(on: machine.id) { $0.showNewChats(listings[machine.id] ?? [:]) }
        }
    }
}
