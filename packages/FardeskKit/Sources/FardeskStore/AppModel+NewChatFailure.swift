import FardeskModels
import Foundation

/// A start that failed keeps everything and always has a way on (#217): Try again, Change something, Start with
/// another agent, Close last. The chat stays on screen with its composer; its messages and the text in the composer
/// stay, and go along to the chat that replaces it.
extension AppModel {
    /// The failure the chat shows above its composer; nil unless its start failed.
    public func newChatFailure(_ ref: SessionRef) -> NewChatFailure? {
        guard case .failed(let reason) = newChats[ref] else { return nil }
        return NewChatFailure(
            reason: reason, machine: machineName(ref.machineID), failedAgent: newChatOrigins[ref]?.request.agent,
            agents: newChatAgents(on: ref.machineID), context: newChatFailureContexts[ref])
    }

    /// Try again: the same choices, a new request. A chat created empty goes under a new id: the machine may still
    /// register the failed id later (a terminal tab that opened late, a start that outlived its wait), and two
    /// processes on one id would answer twice.
    public func retryNewChat(_ ref: SessionRef) {
        guard case .failed = newChats[ref] else { return }
        begin(ref, machineChatID: UUID().uuidString.lowercased())
    }

    /// Change something: the sheet as it was when the chat was created.
    public func newChatDraft(_ ref: SessionRef) -> NewSessionDraft? {
        newChatOrigins[ref]?.draft
    }

    /// Start with another agent: the same folder, computer and mode, the agent's own defaults for the rest.
    public func startNewChat(replacing ref: SessionRef, withAgent agentID: String) -> SessionRef? {
        guard let origin = newChatOrigins[ref] else { return nil }
        var draft = origin.draft
        draft.choose(agent: agentID)
        let agents = newChatAgents(on: ref.machineID)
        let request = draft.request(homeChoices: [], inTerminal: origin.request.terminal == true, agents: agents)
        return createChat(request, on: ref.machineID, draft: draft, replacing: ref)
    }

    /// Close: the chat that never started goes, with what was typed in it.
    public func closeNewChat(_ ref: SessionRef) {
        for pending in outbox.pending(for: ref) { outbox.remove(pending.id) }
        chatCreations[ref]?.cancel()
        chatCreations[ref] = nil
        dropPlaceholder(ref)
    }

    /// Moves what was typed into a chat that failed to the one that replaces it, and drops the failed one. The composer's
    /// draft (text, pictures, files) goes along.
    func carry(from old: SessionRef, to new: SessionRef) {
        for pending in outbox.pending(for: old) { outbox.move(pending.id, to: new) }
        drafts.move(DraftKey(old), to: DraftKey(new))
        chatCreations[old]?.cancel()
        chatCreations[old] = nil
        dropPlaceholder(old)
    }

    /// Everything the app held for a new chat that is gone or moved to another id (not its messages). A chat that is
    /// closed takes its draft with it; one that moved took it along before.
    func dropPlaceholder(_ ref: SessionRef) {
        unconfirmedStarts.remove(ref)
        newChats[ref] = nil
        newChatOrigins[ref] = nil
        newChatFailureContexts[ref] = nil
        drafts.clear(DraftKey(ref))
        browsed[ref] = nil
        stepLogs[ref] = nil
    }
}
