import FardeskClient
import FardeskModels
import Foundation

/// Where a chat this app created stands.
public enum NewChatState: Equatable, Sendable {
    /// The agent or the machine cannot start a chat empty: it is created with the first message sent in it.
    case waitingForFirstMessage
    case creating
    case created
    case failed(String)
}

/// A new chat opens at once (owner, 2026-11-25; #216 for every agent): Create chat opens the normal chat screen in the
/// same moment and the first message is typed there. A machine and agent with "start-empty" (Claude) create the chat
/// right away under an id the app picks; any other (Codex, pi, an older machine) creates it with the first message sent
/// in it, under the id the machine picks, and the screen moves to that id. A message or the first load of the feed waits
/// until the machine has the chat. One path for both: `createChat`.
extension AppModel {
    /// Whether the machine creates a chat without its first message.
    public func startsEmpty(on machineID: UUID) -> Bool {
        machineAnnounces(.startEmpty, on: machineID)
    }

    /// Whether a chat of this agent can be created without its first message: the machine and the agent both can.
    public func startsEmptyChat(on machineID: UUID, agent agentID: String?) -> Bool {
        startsEmpty(on: machineID) && newChatAgents(on: machineID).takes(agentID).startEmpty
    }

    /// Opens a new chat and returns it: created in the background now, or with its first message. `draft` is what the
    /// sheet showed (Change something opens it again); `old` is a chat whose start failed and that this one replaces:
    /// its messages and the text in its composer come along.
    public func createChat(_ request: NewSessionRequest, on machineID: UUID, draft: NewSessionDraft? = nil, replacing old: SessionRef? = nil) -> SessionRef {
        let id = UUID().uuidString.lowercased()
        let ref = SessionRef(machineID: machineID, sessionID: id)
        browsed[ref] = SessionSummary.newChat(id: id, request: request, at: Date())
        newChatOrigins[ref] = NewChatOrigin(request: request, draft: draft ?? .from(request, on: machineID))
        if let old { carry(from: old, to: ref) }
        begin(ref, machineChatID: id)
        return ref
    }

    /// Starts (or starts again) the creation of a new chat; its messages that wait or failed go again behind it.
    func begin(_ ref: SessionRef, machineChatID: String) {
        guard let origin = newChatOrigins[ref] else { return }
        unconfirmedStarts.remove(ref)
        newChatFailureContexts[ref] = nil
        if startsEmptyChat(on: ref.machineID, agent: origin.request.agent) {
            newChats[ref] = .creating
            let request = origin.request.startingEmpty(as: machineChatID)
            chatCreations[ref] = Task { await self.finishCreating(ref, request: request) }
        } else {
            newChats[ref] = .waitingForFirstMessage
        }
        for pending in outbox.pending(for: ref) where pending.isQueued || pending.canRetry {
            outbox.set(pending.id, .queued(waitingFor: nil))
            enqueueDelivery(pending.id)
        }
    }

    /// The first message of a chat that waits for it: the chat is created with it, and the message belongs to that chat.
    func createWithFirstMessage(_ pending: PendingMessage) async {
        guard let origin = newChatOrigins[pending.ref] else { return }
        outbox.set(pending.id, .queued(waitingFor: PendingMessage.startingChat(on: machineName(pending.ref.machineID))))
        newChats[pending.ref] = .creating
        let request = origin.request.startingWith(firstMessage: pending.text)
        let creation = Task { await self.finishCreating(pending.ref, request: request, firstMessage: pending) }
        chatCreations[pending.ref] = creation
        _ = await creation.value
    }

    /// True once the machine has the chat (also for every chat this app did not create); false when creating it failed
    /// or it waits for its first message.
    func chatExists(_ ref: SessionRef) async -> Bool {
        if let creation = chatCreations[ref] { return await creation.value }
        switch newChats[ref] {
        case .failed?, .waitingForFirstMessage?: return false
        case .creating?, .created?, nil: return true
        }
    }

    /// The new chat is still empty: the screen shows the hint for the first message, not loading rows.
    public func isEmptyNewChat(_ ref: SessionRef) -> Bool {
        newChats[ref] != nil && feeds.feed(for: ref).activities.isEmpty && outbox.pending(for: ref).isEmpty
    }

    /// The same for the feed on screen, from its render: the hint changes in the same update as the rows, and the feed
    /// view reads neither the feed nor the outbox for it.
    public func isEmptyNewChat(_ ref: SessionRef, showing render: FeedRender) -> Bool {
        newChats[ref] != nil && !render.hasActivities && !render.hasPending
    }

    /// The one line an empty new chat shows; nil when creating it failed (the card above the composer says why).
    public func newChatHint(_ ref: SessionRef) -> String? {
        guard let state = newChats[ref], let session = sessionOrBrowsed(ref) else { return nil }
        return NewChatHint.text(state: state, folder: FolderLabel.shortened(session.cwd), machine: machineName(ref.machineID))
    }

    private func finishCreating(_ ref: SessionRef, request: NewSessionRequest, firstMessage: PendingMessage? = nil) async -> Bool {
        let started = Date()
        defer { chatCreations[ref] = nil }
        do {
            // On disk first: an app killed after the computer has the start must not ask it again (#478).
            await outboxKeeper.writer.written()
            guard chatCreations[ref] != nil else { return false }
            let result = try await service(forMachine: ref.machineID).newSession(request)
            guard chatCreations[ref] != nil else { return false }
            let chat = created(ref, as: result.sessionId, firstMessage: firstMessage)
            // What went differently than asked (a chat started without its terminal tab) stays in the chat's feed.
            if let notice = result.notice { finishStep(chat, beginStep(chat, notice), as: notice) }
            recordEvent("action", "create the chat: done", machineID: ref.machineID, since: started)
            // The chat exists now: its messages and its first load go at once, the name and the re-read follow (#323).
            Task { await self.settleNewChat(chat) }
            return true
        } catch {
            // The login or the machine was forgotten while the chat was being created: nothing of it may come back.
            guard chatCreations[ref] != nil else { return false }
            if Self.startNotAnswered(error) { return waitForComputer(ref, firstMessage: firstMessage, error: error, since: started) }
            let reason = ErrorText.detail(error)
            newChatFailureContexts[ref] = failureContext(
                error, machineID: ref.machineID, action: "create the chat", surface: .newChat, chat: ref, reason: reason,
                retry: { [weak self] in self?.retryNewChat(ref) })
            newChats[ref] = .failed(reason)
            if let firstMessage { outbox.set(firstMessage.id, .failed(reason)) }
            recordEvent("action", "create the chat: failed (\(error.telemetryCode))", machineID: ref.machineID, since: started)
            failureSignal += 1
            handleFailure(error, machineID: ref.machineID, action: "create the chat", origin: .background)
            return false
        }
    }

    /// The start never reached the computer (it is offline, or the hub or the network could not reach it): nothing was
    /// refused, so no failure. A timeout is not one of these: the computer may have started the chat, and Try again is
    /// the owner's call.
    static func startNotAnswered(_ error: any Error) -> Bool {
        switch SendFailure(error) {
        case .computerOffline, .noAnswer, .linkLost: true
        default: false
        }
    }

    /// The computer did not answer the start: the chat waits for its first message again, and that message waits for
    /// the computer ("Waiting for Studio"); when the computer is back, the outbox sends it and it starts the chat.
    private func waitForComputer(_ ref: SessionRef, firstMessage: PendingMessage?, error: any Error, since started: Date) -> Bool {
        newChatFailureContexts[ref] = nil
        if let firstMessage { outbox.set(firstMessage.id, .queued(waitingFor: machineName(ref.machineID))) }
        newChats[ref] = .waitingForFirstMessage
        recordEvent("action", "create the chat: waits for the computer (\(error.telemetryCode))", machineID: ref.machineID, since: started)
        handleFailure(error, machineID: ref.machineID, action: "create the chat", origin: .background)
        if firstMessage != nil { scheduleResend(for: ref) }
        return false
    }

    /// The machine has the chat. Under another id than the screen's (the machine picked it, or Try again asked for a
    /// new one) the chat moves there: its summary, its messages and the text in its composer, and the screen follows
    /// (`startedSessions`).
    private func created(_ ref: SessionRef, as id: String, firstMessage: PendingMessage?) -> SessionRef {
        guard id != ref.sessionID else {
            newChats[ref] = .created
            return ref
        }
        let real = SessionRef(machineID: ref.machineID, sessionID: id)
        if let origin = newChatOrigins[ref] {
            browsed[real] = SessionSummary.newChat(id: id, request: origin.request, at: Date())
            newChatOrigins[real] = origin
        }
        newChats[real] = .created
        drafts.move(DraftKey(ref), to: DraftKey(real))
        if let firstMessage { handOver(firstMessage, to: real) }
        for pending in outbox.pending(for: ref) { outbox.move(pending.id, to: real) }
        startedSessions[ref] = real
        dropPlaceholder(ref)
        return real
    }

    /// The machine took the words of the first message as the start; its files follow as a reply, never the words again.
    private func handOver(_ first: PendingMessage, to real: SessionRef) {
        guard !first.message.attachments.isEmpty else {
            outbox.move(first.id, to: real)
            return outbox.set(first.id, .sent)
        }
        outbox.markAsked(first.id, session: real)
        outbox.set(first.id, .queued(waitingFor: nil))
        enqueueDelivery(first.id)
    }

    /// After the machine has the chat: the name typed under Advanced, then a re-read of every computer, so the list shows
    /// the chat. Nothing of it waits for these: a slow computer elsewhere held the first message (#323). A chat that was
    /// forgotten meanwhile (its login or its machine went) is neither named nor read.
    private func settleNewChat(_ chat: SessionRef) async {
        guard newChats[chat] != nil else { return }
        await nameNewChat(chat)
        await refreshAll()
    }

    /// The name typed under Advanced, once the machine has the chat.
    private func nameNewChat(_ ref: SessionRef) async {
        let name = newChatOrigins[ref]?.draft.name.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !name.isEmpty else { return }
        _ = await label(.rename(name), ref)
    }
}
