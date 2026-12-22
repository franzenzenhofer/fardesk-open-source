import FardeskClient
import FardeskModels
import Foundation

/// Looks at messages that sit at one check (#446): see `SentWatchdog`.
extension AppModel {
    /// Fails the lost one-check messages of `ref` now (by time), and asks a computer that offers `queued-watch`.
    func checkSentMessages(_ ref: SessionRef) {
        guard outbox.pending(for: ref).contains(where: { $0.state == .sent }) else { return }
        for id in outbox.failLostSent(for: ref, chat: session(ref)?.status) {
            failLostSent(id)
        }
        // Nothing to ask before the computer said what it can do.
        guard !pausedInBackground, let machine = (try? state.machine(id: ref.machineID))?.machine else { return }
        let watches = machine.supports(.queuedWatch)
        let now = Date()
        for message in outbox.pending(for: ref) where (watches || message.awaitsLook) && SentWatchdog.shouldAsk(message, now: now) {
            outbox.noteWatchAsked(message.id, at: now)
            Task { [weak self] in await self?.look(at: message.id) }
        }
    }

    /// Asks a computer that watches; one restored after a restart has its chat read first (#477), where its row may
    /// long be. Without an answer from the computer it stays as it is and is looked at again.
    private func look(at id: UUID) async {
        guard let message = outbox.message(id), message.state == .sent else { return }
        if message.awaitsLook {
            guard await readChat(of: message.ref) else { return }
        }
        if machineSupportsQueuedWatch(message.ref.machineID) { await askComputer(about: id) }
        guard message.awaitsLook else { return }
        outbox.noteLooked(id)
        checkSentMessages(message.ref)
    }

    /// Takes the messages the chat's newest rows show out of the outbox. False when the computer could not be reached.
    /// The rows are not kept: an open chat reads its own.
    private func readChat(of ref: SessionRef) async -> Bool {
        let askedFor = lifetime(of: ref.machineID)
        do {
            let page = try await service(forMachine: ref.machineID).activity(sessionID: ref.sessionID, before: nil, limit: firstPageRows)
            guard lifetime(of: ref.machineID) == askedFor else { return false }
            for target in outbox.reconcile(ref, rows: page.items) { chatContinued(ref, as: target) }
            return true
        } catch {
            // A refusal is an answer too (the chat is gone): time and the computer's word decide then.
            return !error.isTransport
        }
    }

    private func machineSupportsQueuedWatch(_ machineID: UUID) -> Bool {
        (try? state.machine(id: machineID))?.machine?.supports(.queuedWatch) == true
    }

    /// Asks what became of the message; nil answer (404, the computer does not know the id) or a failed call leaves it to the
    /// rule by time.
    private func askComputer(about id: UUID) async {
        guard let message = outbox.message(id), message.state == .sent else { return }
        let answer = try? await service(forMachine: message.ref.machineID)
            .queuedMessageStatus(sessionID: message.ref.sessionID, clientMessageId: message.clientMessageId)
        guard let answer, outbox.message(id)?.state == .sent else { return }
        outbox.noteComputerAnswer(id, answer)
        if answer.state == .lost { failLost(id, answer) }
    }

    /// The computer says the message never reached the chat: "Not sent" with its reason and its failure record, so Report
    /// and Fix it have the record.
    private func failLost(_ id: UUID, _ answer: QueuedMessageStatus) {
        failLost(id, failureId: answer.failureId, reason: answer.reason ?? SentWatchdog.reason)
    }

    /// A message the watchdog called lost by time alone (no computer answer): "Not sent" with a failure context that has
    /// no record, so the row still offers Fix it scoped to the message (#552) even when the daemon supplied nothing.
    private func failLostSent(_ id: UUID) {
        failLost(id, failureId: nil, reason: SentWatchdog.reason)
    }

    private func failLost(_ id: UUID, failureId: String?, reason: String) {
        guard let message = outbox.message(id) else { return }
        // Restored without its files: Try again would send the words alone, so it says what to add.
        let reason = message.filesMissing ? OutboxKeeper.filesNotKept : reason
        let context = failureContext(
            failureId: failureId, machineID: message.ref.machineID, action: "send the message", surface: .message,
            chat: message.ref, reason: reason, retry: { [weak self] in self?.retry(id) })
        outbox.set(id, .failed(reason), failure: context)
    }

    /// While the app is active and a message sits at one check, looks every few seconds; ends when none is left.
    func armSentWatch() {
        guard sentWatch == nil, outbox.hasSent else { return }
        sentWatch = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: SentWatchdog.checkInterval)
                guard let self, !Task.isCancelled else { return }
                if !pausedInBackground { outbox.chatsWithSent.forEach(checkSentMessages) }
                if !outbox.hasSent {
                    sentWatch = nil
                    return
                }
            }
        }
    }
}
