import FardeskClient
import FardeskModels
import Foundation

/// How one attempt to send ended: its number, when it started, and whether the app slept in between.
struct SendAttemptEnd {
    let attempt: Int
    let started: Date
    let wentToBackground: Bool
}

/// What happens when an attempt to send fails, and Cancel on a picture's upload ring (#185, #230).
extension AppModel {
    /// The words of a message whose upload the owner cancelled: it stays in the chat, a tap sends it again.
    public static let cancelledUpload = "you cancelled the upload"

    /// Runs the HTTP work of one attempt as its own task, so `cancelUpload` can stop exactly this message's upload. A
    /// cancel of the delivery itself (the machine is forgotten) reaches it too.
    func sendWork(_ pending: PendingMessage) async throws -> SendAnswer {
        let work = Task { [self] in try await transmit(pending) }
        sendingWork[pending.id] = work
        defer { sendingWork[pending.id] = nil }
        return try await withTaskCancellationHandler { try await work.value } onCancel: { work.cancel() }
    }

    /// Cancel on the ring: stops the upload of the message's files. Offered only while they upload, never once the text
    /// goes, so the text never goes after a cancel. It stays in the chat as not sent ("you cancelled the
    /// upload"): a tap on it sends it again under the same client message id, its long-press menu discards it.
    public func cancelUpload(_ id: UUID) {
        guard uploads.transfer(id) != nil else { return }
        sendingWork[id]?.cancel()
    }

    /// True while a chat that refuses typed text is expected to take it later: it waits at a dialog of its terminal
    /// (however old it is), or it is in the first minutes after its start (`SendFailure.startWindow`), when its computer
    /// may not list the dialog yet. Both as its computer lists it.
    func isNotReadyYet(_ ref: SessionRef, now: Date = Date()) -> Bool {
        guard let session = (try? state.machine(id: ref.machineID))?.sessions.first(where: { $0.id == ref.sessionID }) else { return false }
        return session.waitsAtComputer || now.timeIntervalSince(session.startedAt) < SendFailure.startWindow
    }

    /// One attempt ended with an error: the rule of `SendFailure` decides between another try and "Not sent", and the
    /// event says which, in words (#230).
    func sendFailed(_ error: any Error, _ pending: PendingMessage, _ end: SendAttemptEnd) async {
        let id = pending.id
        // The stream settled it while the call ran (held, "Don't send", its row): that is newer than this error (#326).
        guard outbox.attemptRuns(id, attempt: end.attempt) else {
            let failed = "send the message: failed (\(SendFailure(error).words)), attempt \(end.attempt)"
            return recordEvent("action", "\(failed), already settled by the computer, kept as it is", machineID: pending.ref.machineID, since: end.started)
        }
        // A session the coordinator just started may not be listed on its machine yet: its files wait and go again.
        let startedMoments = (outbox.message(id)?.coordinatorAsked == true && error.isNotFound) || (error.isConflict && isNotReadyYet(pending.ref))
        let failure = SendFailure(error, sessionStarting: startedMoments)
        outbox.noteFailure(id, failure)
        let toCoordinator = pending.ref == coordinatorRef
        let outcome = applyFailure(failure, error, pending, attempt: end.attempt)
        let report = SendAttemptReport(failure: failure, attempt: end.attempt, outcome: outcome, wentToBackground: end.wentToBackground)
        recordEvent("action", report.text, machineID: pending.ref.machineID, since: end.started)
        guard outcome != .cancelled else { return }
        handleFailure(error, machineID: pending.ref.machineID, action: "send the message", origin: .background)
        if outcome != .notSent { scheduleResend(for: outbox.message(id)?.ref ?? pending.ref) }
        // The Coordinator refused: learn whether it ended, so the screen says so and Retry goes through the Coordinator.
        if toCoordinator, outcome == .notSent { await refreshCoordinator() }
    }

    /// What the rule of `SendFailure` makes of the message after a failed attempt: another try, or "Not sent".
    private func applyFailure(_ failure: SendFailure, _ error: any Error, _ pending: PendingMessage, attempt: Int) -> SendAttemptReport.Outcome {
        let id = pending.id
        let answers = machineIsReachable(pending.ref.machineID)
        switch failure.next(afterAttempt: attempt) {
        case .tryAgain:
            outbox.set(id, .queued(waitingFor: failure.waitReason(machine: machineName(pending.ref.machineID), machineAnswers: answers)))
            return answers ? .retryQueued : .waitsForComputer
        case .giveUp where failure == .cancelled:
            outbox.set(id, .failed(Self.cancelledUpload))
            return .cancelled
        case .giveUp:
            let reason = pending.ref == coordinatorRef ? CoordinatorEnd.notSentLine(for: error) : ErrorText.detail(error)
            let ref = outbox.message(id)?.ref ?? pending.ref
            let context = failureContext(
                error, machineID: ref.machineID, action: "send the message", surface: .message, chat: ref, reason: reason,
                retry: { [weak self] in self?.retry(id) })
            outbox.set(id, .failed(reason), failure: context)
            return .notSent
        }
    }
}
