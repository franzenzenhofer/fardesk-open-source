import FardeskClient
import FardeskModels
import Foundation

/// Optimistic sending: the message is in the feed the moment it is tapped, and its state updates in place.
extension AppModel {
    /// What `submit` did with the composer's message.
    public enum SubmitResult: Equatable, Sendable {
        case failed
        case sent
        /// `/clear` ran: open this session.
        case cleared(SessionRef)
        /// The own answer of a card cannot carry attachments: the message was not sent anywhere and the draft stays (#549).
        case blockedByAttachments
        /// The card the owner chose is no longer waiting: the message was not sent anywhere and the draft stays until the
        /// owner chooses where it goes (#546).
        case chosenCardEnded
    }

    /// Queues the message (it shows at once), then sends it in the background. `/clear` alone runs the clear route.
    /// The composer says so (`from`): only its message takes the draft of the chat along.
    public func submit(_ message: OutgoingMessage, to ref: SessionRef, from origin: MessageOrigin = .elsewhere) async -> SubmitResult {
        guard !message.isClearCommand else { return await clearTyped(ref) }
        guard !message.isCompactCommand else { return await compact(ref).map(SubmitResult.cleared) ?? .failed }
        let now = Date()
        let id = outbox.add(message, to: ref, kind: .reply, at: now, knownRows: userRowIDs(in: ref, at: now))
        outboxTook(ref, id, from: origin)
        sendSignal += 1
        // Typed while a /clear of this chat runs: it belongs to the new conversation, which has no id yet (#246).
        if clearingChats.contains(ref) {
            outbox.set(id, .queued(waitingFor: PendingMessage.clearingChat))
            return .sent
        }
        enqueueDelivery(id)
        return .sent
    }

    /// `/clear` typed into a chat: the chat goes on under a new id. A message typed while it runs waits and then goes to
    /// the new conversation, where its bubble moves too; before, it went to the old id and landed in the new conversation
    /// (a chat Fardesk runs) or was refused, while its bubble stayed in the old chat. The Coordinator's chat stays the
    /// Coordinator's: its screen shows the new id at once (#246; before, it kept the old conversation until the hub said
    /// otherwise). A failed clear sends the waiting messages to the chat they were typed in.
    private func clearTyped(_ ref: SessionRef) async -> SubmitResult {
        let wasCoordinator = isCoordinator(ref)
        clearingChats.insert(ref)
        let fresh = await clear(ref)
        clearingChats.remove(ref)
        let waiting = outbox.pending(for: ref).filter { $0.state == .queued(waitingFor: PendingMessage.clearingChat) }
        if let fresh, wasCoordinator { noteCoordinatorStarted(fresh.sessionID) }
        for message in waiting {
            if let fresh { outbox.move(message.id, to: fresh) }
            outbox.set(message.id, .queued(waitingFor: nil))
            enqueueDelivery(message.id)
        }
        return fresh.map(SubmitResult.cleared) ?? .failed
    }

    /// The coordinator's first message: it shows in the empty Coordinator screen and starts its session.
    public func askCoordinatorQueued(_ prompt: String, on machineID: UUID) {
        askCoordinatorQueued(OutgoingMessage(text: prompt), on: machineID)
    }

    /// The first message of the coordinator, with its pictures, files and recording like every other chat's message.
    public func askCoordinatorQueued(_ message: OutgoingMessage, on machineID: UUID, from origin: MessageOrigin = .elsewhere) {
        let ref = SessionRef.pendingCoordinator(on: machineID)
        let id = outbox.add(message, to: ref, kind: .coordinator, at: Date())
        outboxTook(ref, id, from: origin)
        sendSignal += 1
        enqueueDelivery(id)
    }

    /// Sends a message that failed or waits for its machine again, now. One the computer did not send on the owner's
    /// answer goes as a new message (#239).
    public func retry(_ id: UUID) {
        _ = retryDelivery(id)
    }

    /// `retry`, with the delivery to wait for (Fix it checks the message only after its attempt, #563); nil when nothing
    /// was sent.
    func retryDelivery(_ id: UUID) -> Task<Void, Never>? {
        guard let pending = outbox.message(id), pending.canRetry || pending.isQueued else { return nil }
        // The message of a chat whose start failed goes again with the start: Try again.
        if case .failed = newChats[pending.ref] {
            retryNewChat(pending.ref)
            return nil
        }
        outbox.prepareResend(id)
        if pending.canRetry { outbox.set(id, .queued(waitingFor: nil)) }
        return enqueueDelivery(id)
    }

    /// Takes the message out of the chat; a send of it that runs is cancelled, and one that waits for its chat stops
    /// there (`deliver` reads the outbox again after each wait, #323).
    public func discard(_ id: UUID) {
        sendingWork[id]?.cancel()
        outbox.remove(id)
    }

    /// Sends every message queued for a machine (it came back online) and returns when they were tried.
    func flushOutbox(on machineID: UUID) async {
        let tasks = outbox.queued(on: machineID).map { enqueueDelivery($0.id, because: .signOfMachine) }
        for task in tasks { await task.value }
    }

    /// A call to the machine just worked: whatever waited for it to come back goes out now. Every successful call is a
    /// sign the machine is back, also when no stream says so (a hub that lists it online, a stream still reconnecting).
    func noteMachineAnswered(_ machineID: UUID) {
        sendKeptReports()
        continueWaitingRepairs()
        guard !outbox.waitingForMachine(on: machineID, holdLabel: Self.waitingForAnswer).isEmpty else { return }
        Task { await flushOutbox(on: machineID) }
    }

    /// Shown under a message held while its session waits on a permission or question the phone can answer: typed
    /// into the open dialog it would answer it and lose its attachment lines.
    nonisolated static let waitingForAnswer = "your answer"

    /// True while the session waits on a request the phone can answer. A question open only at the computer is not
    /// one: nothing on the phone ends that wait, so a message is never held for it (the daemon refuses it; it then waits as not ready, `isNotReadyYet`).
    func awaitsPhoneAnswer(_ ref: SessionRef) -> Bool {
        guard let session = session(ref), session.status == .waiting else { return false }
        return session.waitingFor?.phoneCanAnswer ?? false
    }

    /// Sends every held message whose session no longer waits on an answer from the phone (called after each state change).
    func releaseAnswerHolds() {
        for pending in outbox.messages where pending.state == .queued(waitingFor: Self.waitingForAnswer) {
            guard !awaitsPhoneAnswer(pending.ref) else { continue }
            enqueueDelivery(pending.id)
        }
    }

    // MARK: Delivery

    /// What started a delivery: the owner (send, Retry) or a sign that the machine is back (stream connected, a call
    /// that worked, the resend timer). Only the second waits while the app is in the background.
    enum DeliveryTrigger {
        case owner
        case signOfMachine
    }

    /// Puts the delivery of a message behind the one sent before it in the same chat, so a text cannot overtake the
    /// picture message before it. Different chats do not wait for each other.
    @discardableResult
    func enqueueDelivery(_ id: UUID, because trigger: DeliveryTrigger = .owner) -> Task<Void, Never> {
        guard let ref = outbox.message(id)?.ref else { return Task {} }
        let previous = deliveryChains[ref]
        let task = Task { [weak self] in
            await previous?.value
            // `stop()` cannot recall a delivery a sign of the machine queued before it: it must not go out behind the
            // user's back (before this check a stopped model sent the same message again, under its own id).
            guard let self, trigger == .owner || !pausedInBackground else { return }
            await deliver(id)
        }
        deliveryChains[ref] = task
        return task
    }

    func deliver(_ id: UUID) async {
        guard let pending = outbox.message(id), pending.isQueued, !pending.waitsForChat else { return }
        if pending.kind == .reply, awaitsPhoneAnswer(pending.ref) {
            return outbox.set(id, .queued(waitingFor: Self.waitingForAnswer))
        }
        let machine = machineName(pending.ref.machineID)
        if outbox.isBehindWaitingMessage(id, holdLabel: Self.waitingForAnswer) {
            outbox.set(id, .queued(waitingFor: PendingMessage.afterEarlier))
            return scheduleResend(for: pending.ref)
        }
        let started = Date()
        let background = backgroundEntries
        let attempt = outbox.startAttempt(id)
        // A chat that waits for its first message is created with this one (#216).
        if newChats[pending.ref] == .waitingForFirstMessage { return await createWithFirstMessage(pending) }
        // A message of a chat this app just created goes out once the machine has the chat; meanwhile it says so.
        let waitsForStart = newChats[pending.ref] == .creating
        if waitsForStart { outbox.set(id, .queued(waitingFor: PendingMessage.startingChat(on: machine))) }
        guard await chatExists(pending.ref) else {
            // The computer did not answer the start: the chat starts with this message once it is back (no failure).
            if newChats[pending.ref] == .waitingForFirstMessage {
                outbox.set(id, .queued(waitingFor: machine))
                return scheduleResend(for: pending.ref)
            }
            // Never silent (#250): the message says why, in the words of the failed start when there are some.
            if case .failed(let reason) = newChats[pending.ref] { outbox.set(id, .failed(reason)) }
            else { outbox.set(id, .failed("The chat could not be created on \(machine)")) }
            outbox.noteFailure(id, .chatNotCreated)
            let report = SendAttemptReport(failure: .chatNotCreated, attempt: attempt, outcome: .notSent, wentToBackground: false)
            return recordEvent("action", report.text, machineID: pending.ref.machineID, since: started)
        }
        // The chat may have moved to the id its machine picked while this message waited for it. A message the owner
        // discarded meanwhile is gone from the outbox: it is not sent (#323).
        guard let current = outbox.message(id) else {
            return recordEvent("action", "send the message: discarded while its chat started", machineID: pending.ref.machineID, since: started)
        }
        if waitsForStart { outbox.set(id, .sending) }
        do {
            let (target, waitsForTurn, keptOn) = try await sendWork(current)
            if let target { outbox.move(id, to: target) }
            // The computer is away and the hub keeps it (#261): safe, never sent again from here; the hub's list follows it.
            if let keptOn { outbox.set(id, .keptOnHub(keptOn)) } else {
                outbox.computerTook(id, waitsForTurn: waitsForTurn)
                armSentWatch()
            }
            resendAttempts[current.ref] = nil
            let done = SendAttemptReport.doneText(attempt: attempt, wentToBackground: backgroundEntries != background)
            recordEvent("action", done, machineID: current.ref.machineID, since: started)
            noteMachineAnswered(current.ref.machineID)
        } catch {
            let attemptEnd = SendAttemptEnd(attempt: attempt, started: started, wentToBackground: backgroundEntries != background)
            await sendFailed(error, current, attemptEnd)
        }
    }

    /// A message that failed with a transport error goes out again by itself: after a growing wait (the stream's own
    /// backoff), while the machine has a live stream or answers. When it does not, nothing is scheduled: the signs of its
    /// return (stream connected, hub says online, any successful call) flush the outbox.
    func scheduleResend(for ref: SessionRef) {
        guard resendTimers[ref] == nil, machineIsReachable(ref.machineID) else { return }
        let attempt = resendAttempts[ref, default: 0]
        resendAttempts[ref] = attempt + 1
        let wait = configuration.backoff.delay(attempt: attempt)
        resendTimers[ref] = Task { [weak self] in
            try? await Task.sleep(for: .seconds(wait))
            guard !Task.isCancelled, let self else { return }
            resendTimers[ref] = nil
            await resend(ref)
        }
    }

    private func resend(_ ref: SessionRef) async {
        let waiting = outbox.pending(for: ref).filter { $0.isWaitingForMachine(except: Self.waitingForAnswer) }
        guard !waiting.isEmpty else { return resendAttempts[ref] = nil }
        let tasks = waiting.map { enqueueDelivery($0.id, because: .signOfMachine) }
        for task in tasks { await task.value }
    }

    func machineIsReachable(_ machineID: UUID) -> Bool {
        !pausedInBackground && (streams[machineID] != nil || (try? state.machine(id: machineID))?.isOnline == true)
    }

    /// What one attempt got: the session a coordinator message started; `waitsForTurn`: the daemon answered `queued` (the
    /// session is busy and reads it after its current turn); `keptOn`: the hub that keeps it for its away computer (#261).
    typealias SendAnswer = (target: SessionRef?, waitsForTurn: Bool, keptOn: String?)

    /// Does the HTTP work. A coordinator message answers with the session it started.
    func transmit(_ pending: PendingMessage) async throws -> SendAnswer {
        switch pending.kind {
        case .reply where !pending.coordinatorAsked && coordinatorHasEnded(pending.ref):
            // An ended Coordinator is asked again, which continues its conversation with its tools; a plain message is
            // refused by an older daemon and by every daemon when pictures come along.
            return try await startCoordinator(pending)
        case .reply:
            let result = try await upload(
                pending.messageToUpload, with: service(forMachine: pending.ref.machineID), to: pending.ref,
                clientMessageId: pending.clientMessageId, progressOf: pending.id
            )
            return (nil, result.isQueued, result.heldOnHub?.hub)
        case .coordinator:
            return try await startCoordinator(pending)
        }
    }

    /// Asks the coordinator once. When the message has files, it moves to the session the ask started right away and is
    /// marked as asked: a failed upload is then retried as a reply carrying only the files, never as a second prompt.
    private func startCoordinator(_ pending: PendingMessage) async throws -> SendAnswer {
        // Try again on the failed step sends the message again (never a second ask beside it).
        let id = pending.id
        let text = pending.text
        // The outbox id goes along: a prompt whose answer was lost runs once when it is sent again (#325).
        let clientMessageId = pending.clientMessageId
        let real = try await runStart(
            origin: pending.ref, action: "ask the coordinator", intro: "Starting the coordinator", again: { [weak self] in self?.retry(id) }
        ) { try await $0.askCoordinator(prompt: text, clientMessageId: clientMessageId) }.get()
        if pending.ref != real { startedSessions[pending.ref] = real }
        noteCoordinatorStarted(real.sessionID)
        // The start takes text only; what came with it goes to the new session the way every reply's files do.
        guard !pending.message.attachments.isEmpty else { return (real, false, nil) }
        outbox.markAsked(pending.id, session: real)
        let result = try await upload(
            pending.message.attachmentsOnly, with: service(forMachine: real.machineID), to: real,
            clientMessageId: pending.clientMessageId, progressOf: pending.id
        )
        return (nil, result.isQueued, result.heldOnHub?.hub)
    }

    /// The ids of the user rows a session's feed shows that could be a message written at `time` arriving.
    func userRowIDs(in ref: SessionRef, at time: Date) -> Set<String> {
        Outbox.userRowIDs(in: feeds.feed(for: ref).activities, newerThan: time.addingTimeInterval(-Outbox.clockSkew))
    }

    /// A user row that repeats a message in flight is that message arriving; it is shown once, as "Claude got it".
    func reconcileOutbox(_ ref: SessionRef) {
        Breadcrumbs.mark("reconcile outbox")
        defer { Breadcrumbs.mark("idle") }
        guard !outbox.pending(for: ref).isEmpty else { return }
        let moved = outbox.reconcile(ref, rows: feeds.feed(for: ref).activities)
        for target in moved { chatContinued(ref, as: target) }
        checkSentMessages(ref)
        armSentWatch()
    }

    /// The computer sent a held message of `old` into `new`, the conversation that took its place (#246): the bubble is
    /// there now, the screen showing `old` follows, and the Coordinator's screen shows its chat under the new id.
    func chatContinued(_ old: SessionRef, as new: SessionRef) {
        if isCoordinator(old) { noteCoordinatorStarted(new.sessionID) }
        continuedChats[old] = new
        reconcileOutbox(new)
    }
}
