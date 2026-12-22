import FardeskModels
import Foundation

/// What the kept outbox writes beside a message whose chat this app is still creating (#478): without it a restart takes
/// the placeholder id for a chat and sends to it.
struct NewChatStart: Codable, Equatable, Sendable {
    let request: NewSessionRequest
    /// The name typed under Advanced.
    let name: String
    /// The start may have reached the computer: it is never asked again without the owner.
    let asked: Bool
    /// The computer's words when it refused it.
    var failure: String?

    /// The reason shown for a start that had no answer when the app ended.
    static let unconfirmed = "Fardesk closed while the chat was starting, so it may exist already"
}

extension AppModel {
    /// What stands behind each new chat that the computer has not confirmed.
    var newChatStarts: [SessionRef: NewChatStart] {
        var starts: [SessionRef: NewChatStart] = [:]
        for (ref, state) in newChats where state != .created {
            guard let origin = newChatOrigins[ref] else { continue }
            var start = NewChatStart(request: origin.request, name: origin.draft.name, asked: state != .waitingForFirstMessage)
            if case .failed(let reason) = state { start.failure = reason }
            starts[ref] = start
        }
        return starts
    }

    /// The new chats of an earlier run, from the messages it kept. One whose start was never asked waits for its first
    /// message again; one that was asked stands as failed, with Try again, until its computer lists it.
    func restoreNewChats(_ kept: [PendingMessage]) {
        for (ref, messages) in Dictionary(grouping: kept.filter { $0.start != nil }, by: \.ref) {
            let starts = messages.compactMap(\.start)
            guard let start = starts.first(where: \.asked) ?? starts.first, let written = messages.first?.createdAt else { continue }
            var draft = NewSessionDraft.from(start.request, on: ref.machineID)
            draft.name = start.name
            newChatOrigins[ref] = NewChatOrigin(request: start.request, draft: draft)
            browsed[ref] = SessionSummary.newChat(id: ref.sessionID, request: start.request, at: written)
            if start.asked {
                let reason = start.failure ?? NewChatStart.unconfirmed
                if start.failure == nil { unconfirmedStarts.insert(ref) }
                newChats[ref] = .failed(reason)
                for message in messages where !message.canRetry { outbox.set(message.id, .failed(reason)) }
            } else {
                newChats[ref] = .waitingForFirstMessage
            }
        }
        outbox.clearStarts()
    }

    /// A start without an answer whose chat the computer lists did happen: it is a chat like any other from here on, and
    /// its messages stay "Not sent" until the owner sends them.
    func confirmStarts() {
        for ref in unconfirmedStarts {
            guard (try? state.machine(id: ref.machineID))?.sessions.contains(where: { $0.id == ref.sessionID }) == true else { continue }
            unconfirmedStarts.remove(ref)
            newChats[ref] = nil
            newChatOrigins[ref] = nil
            browsed[ref] = nil
        }
    }
}
