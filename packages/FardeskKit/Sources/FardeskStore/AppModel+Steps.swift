import FardeskClient
import FardeskModels
import Foundation

/// Actions that start or move a session, with the visible step list in that session's feed.
extension AppModel {
    /// The first request for a feed asks for this many rows only; older rows come when the user scrolls up.
    var firstPageRows: Int { configuration.firstPageRows }
    /// How every "load the newest rows" step starts: a later load that works drops its failed predecessors.
    static let loadingStepPrefix = "Loading the last"

    // MARK: Step logs

    @discardableResult
    func beginStep(_ ref: SessionRef, _ text: String) -> Int {
        stepLogs[ref, default: StepLog()].begin(text)
    }

    func finishStep(_ ref: SessionRef, _ id: Int, as text: String? = nil) {
        stepLogs[ref]?.finish(id, as: text)
    }

    func failStep(_ ref: SessionRef, _ id: Int, reason: String, failure: FailureContext? = nil) {
        stepLogs[ref]?.fail(id, reason: reason, failure: failure)
    }

    /// Takes a step out without a verdict (it was cancelled, nothing to report).
    func dropStep(_ ref: SessionRef, _ id: Int) {
        stepLogs[ref]?.remove(id)
        if stepLogs[ref]?.isEmpty == true { stepLogs[ref] = nil }
    }

    /// The first row of a session proves "Waiting for the first answer..." is over.
    func rowsArrived(for ref: SessionRef) {
        guard stepLogs[ref]?.isRunning == true else { return }
        stepLogs[ref]?.finishRunning()
    }

    public func dismissLog(for ref: SessionRef) {
        stepLogs[ref] = nil
    }

    // MARK: Starting and moving sessions

    /// "Resume" and the like: the steps show on the session you are in, then the new session opens.
    public func resume(_ ref: SessionRef) async -> SessionRef? {
        let id = ref.sessionID
        return try? await runStart(origin: ref, action: "resume the chat", intro: "Resuming the chat") { try await $0.resume(sessionID: id) }.get()
    }

    public func takeover(_ ref: SessionRef) async -> SessionRef? {
        let id = ref.sessionID
        return try? await runStart(origin: ref, action: "take over the chat", intro: "Taking over the chat") { try await $0.takeover(sessionID: id) }.get()
    }

    /// Starts a fresh conversation (`/clear`); the result is the session to open.
    public func clear(_ ref: SessionRef) async -> SessionRef? {
        let id = ref.sessionID
        return try? await runStart(origin: ref, action: "clear the chat", intro: "Clearing the context") { try await $0.clear(sessionID: id) }.get()
    }

    public func fork(_ ref: SessionRef) async -> SessionRef? {
        let id = ref.sessionID
        return try? await runStart(origin: ref, action: "fork the chat", intro: "Forking the chat") { try await $0.fork(sessionID: id) }.get()
    }

    public func newSession(_ request: NewSessionRequest, on machineID: UUID) async -> SessionRef? {
        let origin = SessionRef.starting(on: machineID)
        return try? await runStart(origin: origin, action: "start the chat", intro: startIntro(for: request, on: machineID)) { try await $0.newSession(request) }.get()
    }

    /// "Starting Codex" for a chat of an agent the request names, "Starting Claude" for the machine's own default.
    func startIntro(for request: NewSessionRequest, on machineID: UUID) -> String {
        let named = request.agent.flatMap { id in agents(on: machineID)?.first { $0.id == id }?.displayName }
        return "Starting \(named ?? "Claude")"
    }

    /// One call that answers with a session id: step "<intro> on <machine>...", then "Chat started
    /// (abc123)", then "Waiting for the first answer..." which ends when the first row arrives. A failed step carries
    /// Try again: `again` when given, else the same start once more, and the screen then follows the started chat.
    func runStart(
        origin: SessionRef,
        action: String,
        intro: String,
        step existing: Int? = nil,
        again: (@MainActor () async -> Void)? = nil,
        _ call: @escaping (any FardeskService) async throws -> ActionResult
    ) async -> Result<SessionRef, any Error> {
        let machine = machineName(origin.machineID)
        let step = existing ?? beginStep(origin, "\(intro) on \(machine)...")
        let started = Date()
        do {
            let result = try await call(service(forMachine: origin.machineID))
            let real = SessionRef(machineID: origin.machineID, sessionID: result.sessionId)
            finishStep(origin, step, as: "Chat started (\(result.sessionId.prefix(6)))")
            if let notice = result.notice { finishStep(origin, beginStep(origin, notice), as: notice) }
            var log = stepLogs[origin] ?? StepLog()
            log.begin("Waiting for the first answer...")
            stepLogs[real] = log
            recordEvent("action", "\(action): done", machineID: origin.machineID, since: started)
            return .success(real)
        } catch {
            let retry = again ?? { [weak self] in
                guard let self, case .success(let real) = await self.runStart(origin: origin, action: action, intro: intro, call) else { return }
                if real != origin { self.chatToOpen = real }
            }
            let failure = failureContext(error, machineID: origin.machineID, action: action, surface: .step, chat: origin, retry: retry)
            failStep(origin, step, reason: ErrorText.detail(error), failure: failure)
            recordEvent("action", "\(action): failed (\(error.telemetryCode))", machineID: origin.machineID, since: started)
            failureSignal += 1
            handleFailure(error, machineID: origin.machineID, action: action, origin: .background)
            return .failure(error)
        }
    }
}
