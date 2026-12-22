import FardeskClient
import FardeskModels
import Foundation

/// The starts that act on one chat and answer with the session to open: the words of each step and its call.
enum ChatStart: Hashable, Sendable {
    case resume, takeover, clear, fork, compact

    struct Key: Hashable, Sendable {
        let ref: SessionRef
        let kind: ChatStart
    }

    var action: String {
        switch self {
        case .resume: "resume the chat"
        case .takeover: "take over the chat"
        case .clear: "clear the chat"
        case .fork: "fork the chat"
        case .compact: "compact the chat"
        }
    }

    var intro: String {
        switch self {
        case .resume: "Resuming the chat"
        case .takeover: "Taking over the chat"
        case .clear: "Clearing the context"
        case .fork: "Forking the chat"
        case .compact: "Writing a summary"
        }
    }

    func call(on service: any FardeskService, sessionID: String) async throws -> ActionResult {
        switch self {
        case .resume: try await service.resume(sessionID: sessionID)
        case .takeover: try await service.takeover(sessionID: sessionID)
        case .clear: try await service.clear(sessionID: sessionID)
        case .fork: try await service.fork(sessionID: sessionID)
        case .compact: try await service.compact(sessionID: sessionID)
        }
    }
}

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
    public func resume(_ ref: SessionRef) async -> SessionRef? { await start(.resume, ref) }

    public func takeover(_ ref: SessionRef) async -> SessionRef? { await start(.takeover, ref) }

    /// Starts a fresh conversation (`/clear`); the result is the session to open.
    public func clear(_ ref: SessionRef) async -> SessionRef? { await start(.clear, ref) }

    public func fork(_ ref: SessionRef) async -> SessionRef? { await start(.fork, ref) }

    /// Starts `kind` on the chat `ref` and returns the session to open. Nil when it failed: `runStart` already shows the
    /// failed step with Try again, so nothing is lost here. Nil too while the same start of the same chat still runs (a
    /// double tap sends one request).
    func start(_ kind: ChatStart, _ ref: SessionRef) async -> SessionRef? {
        let key = ChatStart.Key(ref: ref, kind: kind)
        guard chatStarts[key] == nil else { return nil }
        return await run(key).value
    }

    /// The answer of the resume of `ref`: the one that runs, else a new one (#454).
    func joinResume(_ ref: SessionRef) async -> SessionRef? {
        let key = ChatStart.Key(ref: ref, kind: .resume)
        return await (chatStarts[key] ?? run(key)).value
    }

    private func run(_ key: ChatStart.Key) -> Task<SessionRef?, Never> {
        let (kind, ref) = (key.kind, key.ref)
        let task = Task<SessionRef?, Never> {
            defer { chatStarts[key] = nil }
            let id = ref.sessionID
            return try? await runStart(origin: ref, action: kind.action, intro: kind.intro) { try await kind.call(on: $0, sessionID: id) }.get()
        }
        chatStarts[key] = task
        return task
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
