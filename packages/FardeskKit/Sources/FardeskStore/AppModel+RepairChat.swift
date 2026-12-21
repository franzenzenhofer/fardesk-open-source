import FardeskModels
import Foundation

/// The repair of a chat and of one message of it (#442, #552, #563): the direct steps of `FixItAction`, scoped to what
/// was tapped, and the fresh checks of `RepairCheck`.
extension AppModel {
    func chatSteps(_ run: RepairRun, chat ref: SessionRef, message: UUID?) -> RepairSteps? {
        guard let session = chatSummary(ref) else { return nil }
        return RepairSteps(
            verify: { [unowned self] run in
                if let message { return await self.verifyMessage(message) }
                return await self.verifyChat(run.currentChat ?? ref)
            },
            direct: { [unowned self] run in
                if let message, await self.messageArrived(message) { return .acted("The message had arrived.", successor: nil) }
                return await self.directChatRepair(run.currentChat ?? ref, only: message)
            },
            instruction: { [unowned self] run, evidence in self.chatInstruction(run, chat: run.currentChat ?? ref, evidence: evidence) },
            helperPlace: HelperPlace(machineID: ref.machineID, cwd: session.cwd, home: session.home),
            helperName: FixItPlan.name(for: session)
        )
    }

    func chatSummary(_ ref: SessionRef) -> SessionSummary? {
        (try? state.machine(id: ref.machineID))?.sessions.first { $0.id == ref.sessionID }
    }

    /// Reads the computer again and decides with `RepairCheck.chat`.
    func verifyChat(_ ref: SessionRef) async -> RepairVerdict {
        await refresh(machine: ref.machineID)
        let name = machineName(ref.machineID)
        guard machineAnswers(ref.machineID) else { return .blocked("\(name) does not answer.") }
        guard let session = chatSummary(ref) else { return .blocked("The chat is not listed on \(name).") }
        let feed = feeds.feed(for: ref)
        let untypable = feed.terminalRequests.contains { TerminalRequestPresentation($0).map { !$0.hasAnswerControl } ?? false }
        let quiet = Date().timeIntervalSince(session.updatedAt)
        return RepairCheck.chat(session, notSent: outbox.pending(for: ref).filter(\.canRetry).count, requestCannotBeTyped: untypable, quietFor: quiet)
    }

    func verifyMessage(_ id: UUID) async -> RepairVerdict {
        _ = await messageArrived(id)
        return RepairCheck.message(outbox.message(id))
    }

    /// Before anything is sent again: asks the computer what became of a message it may already have (#563). True when
    /// it arrived (the message is marked delivered, nothing is sent twice).
    func messageArrived(_ id: UUID) async -> Bool {
        guard let message = outbox.message(id) else { return true }
        guard message.state != .delivered else { return true }
        guard (try? state.machine(id: message.ref.machineID))?.machine?.supports(.queuedWatch) == true else { return false }
        let answer = try? await service(forMachine: message.ref.machineID)
            .queuedMessageStatus(sessionID: message.ref.sessionID, clientMessageId: message.clientMessageId)
        guard answer?.state == .delivered else { return false }
        outbox.set(id, .delivered)
        return true
    }

    /// The direct steps of `FixItAction` for one chat; `only` limits a resend to the tapped message (#563).
    func directChatRepair(_ ref: SessionRef, only: UUID?) async -> DirectRepair {
        guard let session = chatSummary(ref) else { return .failed("the chat is not listed") }
        let facts = fixItFacts(session, machineOnline: machineAnswers(ref.machineID), ref: ref, failure: nil, only: only)
        switch FixItAction.decide(facts) {
        case .takeOver(let askAgain, let resend):
            guard let taken = await takeover(ref) else { return .failed("taking the chat over from its terminal did not work") }
            if askAgain { _ = await submit(OutgoingMessage(text: FixItWords.askAgain), to: taken) }
            let moved = resend ? await sendAgain(from: ref, to: taken, only: only) : ""
            return .acted("Took the chat over from its terminal.\(moved)", successor: taken == ref ? nil : taken)
        case .resume(let resend):
            guard let resumed = await resume(ref) else { return .failed("resuming the chat did not work") }
            let moved = resend ? await sendAgain(from: ref, to: resumed, only: only) : ""
            return .acted("Resumed the chat.\(moved)", successor: resumed == ref ? nil : resumed)
        case .resend:
            return .acted("Sent again:\(await sendAgain(from: ref, to: ref, only: only))", successor: nil)
        case .helper:
            return .none
        }
    }

    /// Sends the "Not sent" messages of `ref` again (only `only` when given) and waits for each attempt: in place when the
    /// chat kept its id, else the same message (same id, nothing copied or discarded) moves into the chat that went on
    /// (#563). A message the computer already has is not sent twice. The result in words.
    func sendAgain(from ref: SessionRef, to target: SessionRef, only: UUID?) async -> String {
        var sent = 0
        for message in outbox.pending(for: ref).filter(\.canRetry) where only == nil || message.id == only {
            if await messageArrived(message.id) { continue }
            if target != ref { outbox.move(message.id, to: target) }
            guard let delivery = retryDelivery(message.id) else { continue }
            await delivery.value
            sent += 1
        }
        return sent > 0 ? " \(Plural.count(sent, "message")) sent again." : ""
    }

    /// The facts the decision reads: the chat, its feed and its "Not sent" messages (only `only` when given).
    func fixItFacts(_ session: SessionSummary, machineOnline: Bool, ref: SessionRef, failure: FailureContext?, only: UUID? = nil) -> FixItFacts {
        let feed = feeds.feed(for: ref)
        let requests = feed.pendingRequests + feed.terminalRequests
        let failed = outbox.pending(for: ref).filter { $0.canRetry && (only == nil || $0.id == only) }
        var facts = FixItFacts()
        facts.machineOnline = machineOnline
        facts.canTakeover = session.can(.takeover)
        facts.canResume = session.can(.resume)
        facts.canMessage = session.can(.message)
        facts.waitsAtComputer = session.waitsAtComputer
        facts.requestCannotBeTyped = feed.terminalRequests.contains { TerminalRequestPresentation($0).map { !$0.hasAnswerControl } ?? false }
        facts.requestWaiting = !requests.isEmpty || session.status == .waiting
        facts.notSent = failed.count
        facts.reasons = [failure?.reason].compactMap { $0 } + failed.compactMap { message -> String? in
            if case .failed(let reason) = message.state { reason } else { nil }
        }
        return facts
    }

    /// The one instruction (#561) for this chat: the request it waits on, the failure, the last lines and the evidence.
    func chatInstruction(_ run: RepairRun, chat ref: SessionRef, evidence: [String]) -> String {
        guard let session = chatSummary(ref) ?? chatSummary(run.target.chat ?? ref) else {
            return FixItPlan.failurePrompt(run.failure ?? missingFailure(ref), initiator: run.initiator, evidence: evidence)
        }
        let feed = feeds.feed(for: ref)
        let request = (feed.pendingRequests + feed.terminalRequests).lazy.compactMap(FixItPlan.request).first
        let remote = !machineAnswers(ref.machineID)
        let context = FixItContext(
            machineName: machineName(ref.machineID), remote: remote, request: request, failure: run.failure,
            recentLines: FixItPlan.recentLines(feed.activities), initiator: run.initiator, evidence: evidence)
        return FixItPlan.prompt(for: session, context: context)
    }

    /// The failure words for a chat the app no longer lists.
    func missingFailure(_ ref: SessionRef) -> FailureContext {
        FailureContext(
            failureId: nil, machineID: ref.machineID, machineName: machineName(ref.machineID), action: "open the chat \(ref.sessionID)",
            reason: "the chat is not listed", surface: .notice, chatID: ref.sessionID)
    }
}
