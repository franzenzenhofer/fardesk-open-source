import FardeskClient
import FardeskModels
import Foundation

/// What the demo does when the user acts: every change stays in memory and the pretend Claude answers with one canned line.
extension DemoMachineService {
    func message(sessionID: String, text: String, attachments: [String]?, clientMessageId: String?) async throws -> MessageResult {
        let current = try world.record(sessionID, on: machineKey).summary
        guard current.replyMode == .composer else { throw DemoWorld.conflict("This chat has ended. Resume it first.") }
        try world.refuseFirstSend(clientMessageId)
        let user = try world.row("user", id: world.newID("demo-user"), ["text": text])
        var reply = DemoReply(for: text)
        var rows = [user]
        if reply == .runningStep {
            rows.append(try world.row("tool", id: world.newID("demo-step"), [
                "tool": "Bash", "title": DemoReply.runningStepTitle, "status": "running", "hasDetail": false, "durationMs": NSNull(),
            ]))
        } else if try stepRuns(sessionID) {
            // A message written while the long step runs waits below it; the turn goes on.
            reply = .runningStep
        }
        try world.working(sessionID, on: machineKey, adding: rows, reply: reply)
        // A busy session reads the message after its current turn: the daemon says so with `queued: true`.
        return MessageResult(queued: current.status == .working ? true : nil)
    }

    /// The chat's newest tool row still runs (the long step of `DemoReply.runningStep`).
    private func stepRuns(_ sessionID: String) throws -> Bool {
        let tool = try world.record(sessionID, on: machineKey).activities.last { if case .tool = $0 { true } else { false } }
        guard case .tool(let row)? = tool else { return false }
        return row.status == .running
    }

    func stop(sessionID: String) async throws {
        try world.change(sessionID, on: machineKey, patch: ["status": "idle", "canStop": false])
    }

    func kill(sessionID: String, closeTab: Bool) async throws -> KillResult {
        try world.change(sessionID, on: machineKey, patch: ["status": "ended", "waitingFor": NSNull(), "canStop": false, "owned": false, "replyMode": "resume"])
        return try DemoJSON.decode(from: ["ok": true, "closed": "none"])
    }

    func resume(sessionID: String) async throws -> ActionResult {
        try world.change(sessionID, on: machineKey, patch: ["status": "idle", "owned": true, "replyMode": "composer"])
        return try result(sessionID)
    }

    func takeover(sessionID: String) async throws -> ActionResult {
        try world.change(sessionID, on: machineKey, patch: ["owned": true, "replyMode": "composer"])
        return try result(sessionID)
    }

    /// The demo has no computer to open a window on: the chat simply carries on as it is.
    func openInTerminal(sessionID: String) async throws -> ActionResult {
        try result(sessionID)
    }

    func fork(sessionID: String) async throws -> ActionResult {
        let source = try world.record(sessionID, on: machineKey)
        return try result(startSession(from: source, title: "\(source.summary.title) (fork)", keepingRows: true).summary.id)
    }

    func clear(sessionID: String) async throws -> ActionResult {
        // The Coordinator stays the one chat it is, its history in view.
        guard sessionID != SessionSummary.coordinatorID else {
            let note = try world.row("system", id: world.newID("demo-clear"), ["text": "Cleared. The Coordinator starts fresh from here."])
            try world.change(sessionID, on: machineKey, adding: [note])
            return try result(sessionID)
        }
        let source = try world.record(sessionID, on: machineKey)
        return try result(startSession(from: source, title: source.summary.title, keepingRows: false).summary.id)
    }

    func compact(sessionID: String) async throws -> ActionResult {
        let note = try world.row("system", id: world.newID("demo-compact"), ["text": "Conversation compacted"])
        try world.change(sessionID, on: machineKey, patch: ["status": "idle"], adding: [note])
        return try result(sessionID)
    }

    func mute(sessionID: String, muted: Bool) async throws {
        try world.change(sessionID, on: machineKey, patch: ["muted": muted])
    }

    /// The demo shows the new model at once; a real machine shows it after the next answer.
    func setModel(sessionID: String, model: String?) async throws -> ActionResult {
        let named = model == ModelChoice.defaultName ? nil : model
        try world.change(sessionID, on: machineKey, patch: ["model": DemoJSON.orNull(named)])
        return try result(sessionID)
    }

    func label(sessionID: String, _ request: LabelRequest) async throws {
        var label = try DemoJSON.dictionary(world.record(sessionID, on: machineKey).summary.label)
        if let name = request.name { label["name"] = DemoJSON.orNull(name) }
        if let color = request.color { label["color"] = DemoJSON.orNull(color?.hex) }
        if let pinned = request.pinned { label["pinned"] = pinned }
        try world.change(sessionID, on: machineKey, patch: ["label": label])
    }

    /// The demo names a chat after its folder and title, the same form a real machine uses.
    func generateName(sessionID: String) async throws -> NameResult {
        world.trouble.onCall?("name")
        let summary = try world.record(sessionID, on: machineKey).summary
        let folder = summary.cwd.split(separator: "/").last.map(String.init) ?? summary.cwd
        let name = "\(folder): \(summary.title)"
        try await label(sessionID: sessionID, .rename(name))
        return NameResult(ok: true, name: name)
    }

    // The demo is read-only (every session action is greyed out there): nothing is ever hidden.
    func hide(sessionID: String) async throws { throw DemoWorld.conflict("The demo list cannot change.") }
    func unhide(sessionID: String) async throws { throw DemoWorld.conflict("The demo list cannot change.") }
    func hiddenSessions() async throws -> [HiddenSession] { [] }

    func decide(sessionID: String, requestID: String, decision: PermissionDecision, message: String?) async throws {
        let pending = try pendingRow(sessionID, requestID: requestID, kind: "permission")
        var fields = try DemoJSON.dictionary(pending)
        fields["state"] = decision == .deny || decision == .revise ? "denied" : "allowed"
        try world.working(sessionID, on: machineKey, replacing: DemoJSON.decode(Activity.self, from: fields))
    }

    func answer(sessionID: String, requestID: String, request: AnswerRequest) async throws {
        try closeQuestion(sessionID, requestID: requestID, answer: (request.answers ?? [request.option]).joined(separator: " | "))
    }

    func chatAboutQuestion(sessionID: String, requestID: String, message: String?) async throws {
        try closeQuestion(sessionID, requestID: requestID, answer: Self.chatAnswer)
    }

    /// What the real daemon writes into a question that was handed to the chat.
    static let chatAnswer = "Chat about this"

    private func closeQuestion(_ sessionID: String, requestID: String, answer: String) throws {
        let pending = try pendingRow(sessionID, requestID: requestID, kind: "question")
        var fields = try DemoJSON.dictionary(pending)
        fields["state"] = "answered"
        fields["answer"] = answer
        try world.working(sessionID, on: machineKey, replacing: DemoJSON.decode(Activity.self, from: fields))
    }

    func answerDialog(sessionID: String, requestID: String, answer: String) async throws {
        throw DemoWorld.conflict("The demo has no Claude Code dialogs.")
    }

    func newSession(_ request: NewSessionRequest) async throws -> ActionResult {
        world.trouble.onCall?("new")
        try await world.failFirstStart()
        try await world.slowOrOfflineStart()
        let id = request.sessionId ?? world.newID("demo-session")
        let now = DemoJSON.iso(world.clock())
        let prompt = request.prompt.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
        let title = prompt.map { String($0.prefix(60)) } ?? URL(fileURLWithPath: request.cwd).lastPathComponent
        let agent = request.agent ?? AgentKind.defaultID
        // A chat of another agent says what it can do, as the real daemon does for every chat: without the list such a
        // chat counts as read only.
        let capabilities: Any = agent == AgentKind.defaultID ? NSNull() : ["list", "read", "live", "name", "message", "end"]
        let summary: SessionSummary = try DemoJSON.decode(from: [
            "capabilities": capabilities,
            "id": id, "title": title, "cwd": request.cwd, "status": "idle", "waitingFor": NSNull(), "owned": true, "replyMode": "composer",
            "canStop": false, "summary": "", "model": DemoJSON.orNull(request.model), "pid": NSNull(), "muted": false,
            "permissionMode": (request.permissionMode?.rawValue ?? "default") as Any, "contextTokens": NSNull(), "cacheExpiresAt": NSNull(), "lastTurnAt": NSNull(),
            "startedAt": now, "updatedAt": now, "label": ["name": NSNull(), "color": NSNull(), "pinned": false],
            "agent": agent, "background": 0, "home": DemoJSON.orNull(request.home ?? "Personal"),
            "autoColor": nextAutoColour().hex,
        ])
        world.insert(DemoFixture.SessionRecord(machine: machineKey, summary: summary, activities: [], details: [:]))
        // An empty start (feature "start-empty") waits for its first message, like the real daemon.
        guard let prompt else { return try result(id) }
        let row = try world.row("user", id: world.newID("demo-user"), ["text": prompt])
        try world.working(id, on: machineKey, adding: [row])
        return try result(id)
    }

    // MARK: Helpers

    /// The first preset no session of this machine shows yet (the real daemon picks the farthest one; the demo only needs a distinct one).
    private func nextAutoColour() -> LabelColor {
        let shown = Set(world.sessions(of: machineKey).compactMap { $0.label.color ?? $0.autoColor })
        let free = LabelPalette.presets.first { !shown.contains($0.color) } ?? LabelPalette.presets[0]
        return free.color
    }

    private func result(_ sessionID: String) throws -> ActionResult {
        try DemoJSON.decode(from: ["sessionId": sessionID])
    }

    private func pendingRow(_ sessionID: String, requestID: String, kind: String) throws -> Activity {
        let rows = try world.record(sessionID, on: machineKey).activities
        for row in rows {
            switch row {
            case .permission(let found) where kind == "permission" && found.requestId == requestID && found.state == .pending: return row
            case .question(let found) where kind == "question" && found.requestId == requestID && found.state == .pending: return row
            default: continue
            }
        }
        throw DemoWorld.conflict("This request was already answered.")
    }

    private func startSession(from source: DemoFixture.SessionRecord, title: String, keepingRows: Bool) throws -> DemoFixture.SessionRecord {
        let id = world.newID("demo-session")
        let now = DemoJSON.iso(world.clock())
        let summary = try DemoJSON.patched(source.summary, [
            "id": id, "title": title, "status": "idle", "waitingFor": NSNull(), "canStop": false, "startedAt": now, "updatedAt": now,
            "owned": true, "replyMode": "composer",
        ])
        let rows = keepingRows ? source.activities.filter { !isPending($0) } : []
        let record = DemoFixture.SessionRecord(machine: machineKey, summary: summary, activities: rows, details: keepingRows ? source.details : [:])
        world.insert(record)
        return record
    }

    private func isPending(_ row: Activity) -> Bool {
        switch row {
        case .permission(let request): request.state == .pending
        case .question(let request): request.state == .pending
        case .dialog(let request): request.isPending
        default: false
        }
    }
}
