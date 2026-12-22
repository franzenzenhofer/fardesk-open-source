import FardeskClient
import FardeskModels
import Foundation

/// The ways to try a failure again, by `FailureContext.id`: what a surface's Try again runs. Bounded: a failure older
/// than the newest `capacity` is no longer on any screen.
@MainActor
struct FailureRetries {
    static let capacity = 64

    private var retries: [UUID: @MainActor () async -> Void] = [:]
    private var order: [UUID] = []

    mutating func add(_ id: UUID, _ retry: @escaping @MainActor () async -> Void) {
        retries[id] = retry
        order.append(id)
        while order.count > Self.capacity { retries[order.removeFirst()] = nil }
    }

    func retry(for id: UUID) -> (@MainActor () async -> Void)? { retries[id] }
}

/// Row 3.3 of round 15 (#218): Try again and "Report to the Coordinator" on every failure that comes from a computer.
///
/// Where a report goes (decision 2, `FailureReportRoute`): to the Coordinator when one is on and reads failure records;
/// else to a helper chat on the computer that failed (the way "Fix it" starts one); else it is kept on this phone.
/// "Later" is exact: a kept report goes the next time a computer answers this app (its live connection opens, the hub
/// lists it online again, or any call to it works), to the Coordinator when it answers, else to its own computer when
/// that is the one that answers. Kept reports are on disk next to the offline cache, so they survive a restart.
extension AppModel {
    /// The one way a failure of a computer is made for a surface: it always carries its Try again (`retry`), and the
    /// record id the computer sent, if any.
    func failureContext(
        _ error: any Error, machineID: UUID, action: String, surface: FailureSurface, chat: SessionRef?, reason: String? = nil,
        retry: @escaping @MainActor () async -> Void
    ) -> FailureContext {
        failureContext(
            failureId: error.failureId, machineID: machineID, action: action, surface: surface, chat: chat,
            reason: reason ?? ErrorText.detail(error), retry: retry)
    }

    /// The same for a failure the app knows only in words (a load that got no answer): no record, so no report.
    func failureContext(
        failureId: String?, machineID: UUID, action: String, surface: FailureSurface, chat: SessionRef?, reason: String,
        retry: @escaping @MainActor () async -> Void
    ) -> FailureContext {
        let context = FailureContext(
            failureId: failureId, machineID: machineID, machineName: machineName(machineID), action: action, reason: reason,
            surface: surface, chatID: chat?.sessionID)
        failureRetries.add(context.id, retry)
        return context
    }

    /// The controls a surface shows for a failure (`FailureWays`).
    public func failureWays(for failure: FailureContext) -> [FailureWay] {
        FailureWays.ways(for: failure, report: failureReports.state(of: failure.failureId))
    }

    /// The chat a report went to; a tap on "Reported" opens it.
    public func reportedChat(for failure: FailureContext) -> SessionRef? {
        guard case .reported(let chat)? = failureReports.state(of: failure.failureId) else { return nil }
        return chat
    }

    /// A tap on one control of a failure (`FailureWaysView`, the alert): Try again, or Report (it runs on). The result is
    /// a chat to open: "Reported" opens the chat that got the report and sends nothing.
    public func act(_ way: FailureWay, on failure: FailureContext) -> SessionRef? {
        switch way {
        case .tryAgain: tryAgain(failure)
        case .fixIt: fix(failure)
        case .report: Task { await reportFailure(failure) }
        case .reported: return reportedChat(for: failure)
        case .reporting, .kept: break
        }
        return nil
    }

    /// Try again: the same request once more. The alert closes and a failed step leaves the log (the new attempt adds
    /// its own); a notice is dismissed by its view.
    public func tryAgain(_ failure: FailureContext) {
        guard let retry = failureRetries.retry(for: failure.id) else { return }
        if lastErrorFailure?.id == failure.id { dismissError() }
        // The owner asked again: a second failure is said again, also with the words of the first.
        if failure.surface == .alert { alertGate = AlertGate() }
        if failure.surface == .step, let chat = failure.chat {
            stepLogs[chat]?.removeFailure(failure.id)
            if stepLogs[chat]?.isEmpty == true { stepLogs[chat] = nil }
        }
        Task { await retry() }
    }

    /// "Report to the Coordinator": one tap, nothing typed. A failure without a record id has no report; a second tap
    /// sends nothing. The result is where the report stands.
    @discardableResult
    public func reportFailure(_ failure: FailureContext) async -> FailureReportState? {
        guard let id = failure.failureId, failureReports.begin(id) else { return failureReports.state(of: failure.failureId) }
        guard let state = await deliver(failure, tappedAt: Date(), kept: false) else { return nil }
        // The alert closed with the tap: the list says what became of the report.
        if failure.surface == .alert { showNotice(reportNotice(state, machine: failure.machineName), in: .list) }
        return state
    }

    /// The notice after a report from the alert.
    func reportNotice(_ state: FailureReportState, machine: String) -> ActionFeedback {
        switch state {
        case .reported(let chat?) where chat == coordinatorRef:
            ActionFeedback(text: "Reported to the Coordinator.", state: .succeeded, opens: chat)
        case .reported(let chat): ActionFeedback(text: "Reported to a helper chat on \(machine).", state: .succeeded, opens: chat)
        case .kept, .sending: ActionFeedback(text: FailureReportWords.kept, state: .info)
        }
    }

    /// Sends the reports kept on this phone, when a Coordinator or their computer answers now. Called whenever a
    /// computer answers (see the type's comment); at most one run at a time.
    @discardableResult
    func sendKeptReports() -> Task<Void, Never>? {
        guard phase == .ready, !failureReports.kept.isEmpty, !sendingKeptReports else { return nil }
        let due = failureReports.kept.filter { !reportRoutes(for: $0.failure).isEmpty }
        guard !due.isEmpty else { return nil }
        sendingKeptReports = true
        let login = loginLifetime
        return Task {
            for report in due {
                guard login == loginLifetime, let id = report.failure.failureId else { continue }
                failureReports.resend(id)
                _ = await deliver(report.failure, tappedAt: report.tappedAt, kept: true)
            }
            // The flag belongs to the login that set it: a later one may have a run of its own by now.
            if login == loginLifetime { sendingKeptReports = false }
        }
    }

    /// Where a report can go now, best first: the Coordinator, then a helper chat on its computer. Empty: keep it.
    func reportRoutes(for failure: FailureContext) -> [FailureReportRoute] {
        let failing = (try? state.machine(id: failure.machineID))?.isOnline == true
        let hub = CoordinatorPresentation.defaultMachine(in: state.machines)
        let coordinatorAnswers = hub.map { $0.isOnline && $0.machine?.coordinatorEnabled == true && $0.machine?.supports(.failureRecords) == true } ?? false
        let first = FailureReportRoute.decide(
            failingMachine: failure.machineID, failingMachineOnline: failing, coordinatorMachine: hub?.id, coordinatorAnswers: coordinatorAnswers)
        switch first {
        case .keep: return []
        case .helperChat: return [first]
        case .coordinator: return failing ? [first, .helperChat(failure.machineID)] : [first]
        }
    }

    /// Tries each route in turn; when none takes it, the report is kept. Nil: the login or the computer of the report
    /// was forgotten on the way, so nothing more is tried or written (#481).
    private func deliver(_ failure: FailureContext, tappedAt: Date, kept: Bool) async -> FailureReportState? {
        guard let id = failure.failureId else { return .kept }
        let askedFor = lifetime(of: failure.machineID)
        for route in reportRoutes(for: failure) {
            let chat = await send(failure, via: route, tappedAt: tappedAt, kept: kept)
            guard lifetime(of: failure.machineID) == askedFor else { return nil }
            guard let chat else { continue }
            failureReports.reported(id, to: chat)
            saveFailureReports()
            return .reported(chat)
        }
        failureReports.keep(failure, tappedAt: tappedAt)
        saveFailureReports()
        recordEvent("report", "report kept on the phone: nothing answers", machineID: failure.machineID)
        return .kept
    }

    /// One attempt on one route; the chat that got the report, or nil when the call failed (the next route is tried).
    private func send(_ failure: FailureContext, via route: FailureReportRoute, tappedAt: Date, kept: Bool) async -> SessionRef? {
        let started = Date()
        let keptUntil = kept ? started : nil
        let identity = configuration.telemetryIdentity
        let askedFor = lifetime(of: failure.machineID)
        do {
            switch route {
            case .coordinator(let machineID):
                let text = FailureReportText.text(failure, forCoordinator: true, app: identity, tappedAt: tappedAt, keptUntil: keptUntil, initiator: initiator(for: failure.machineID))
                let result = try await service(forMachine: machineID).askCoordinator(prompt: text)
                guard lifetime(of: failure.machineID) == askedFor else { return nil }
                if machineID == hubMachineID { noteCoordinatorStarted(result.sessionId) }
                recordEvent("report", "report sent to the coordinator", machineID: machineID, since: started)
                return SessionRef(machineID: machineID, sessionID: result.sessionId)
            case .helperChat(let machineID):
                let text = FailureReportText.text(failure, forCoordinator: false, app: identity, tappedAt: tappedAt, keptUntil: keptUntil, initiator: initiator(for: failure.machineID))
                // The home folder: the failure may be the chat's own folder.
                let request = NewSessionRequest(cwd: "~", prompt: text, worktree: false, model: nil)
                let result = try await service(forMachine: machineID).newSession(request)
                guard lifetime(of: failure.machineID) == askedFor else { return nil }
                let helper = SessionRef(machineID: machineID, sessionID: result.sessionId)
                _ = await label(.rename(FailureReportText.helperName(for: failure)), helper, notice: .failure(helper))
                recordEvent("report", "report sent to a helper chat", machineID: machineID, since: started)
                return helper
            case .keep:
                return nil
            }
        } catch {
            guard lifetime(of: failure.machineID) == askedFor else { return nil }
            recordEvent("report", "report not sent (\(error.telemetryCode))", machineID: failure.machineID, since: started)
            return nil
        }
    }

    func saveFailureReports() {
        do {
            try configuration.cache.saveFailureReports(failureReports)
        } catch {
            report(error, area: "keep the failure reports", machineID: nil)
        }
    }
}

/// The words of the report controls that are not a button title.
public enum FailureReportWords {
    public static let kept = "Kept on this phone. The report goes when a computer answers."
}
