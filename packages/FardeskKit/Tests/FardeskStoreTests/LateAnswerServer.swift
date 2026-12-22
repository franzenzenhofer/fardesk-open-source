import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation

/// A real local server for answers that arrive late: `hold(_:answering:)` makes the next request that matches wait until
/// `release()`, then answer what was given; every other request gets the `answer` of the init at once. Requests are
/// answered concurrently, so the held one holds back no other.
final class LateAnswerServer: @unchecked Sendable {
    private let held: HeldRequest
    private let server: LocalHTTPServer

    init(answer: @escaping @Sendable (LocalHTTPRequest) -> LocalHTTPResponse) throws {
        let held = HeldRequest()
        self.held = held
        server = try LocalHTTPServer(concurrent: true) { request in held.take(request) ?? answer(request) }
    }

    var port: UInt16 { server.port }
    /// Every request the server read, in order.
    var requests: [LocalHTTPRequest] { server.requests }
    var url: URL { URL(string: "http://127.0.0.1:\(port)")! }

    func start() async throws { try await server.start() }

    /// Lets a held request go first, so no thread of the server waits after the test.
    func stop() {
        release()
        server.stop()
    }

    func hold(_ matches: @escaping @Sendable (LocalHTTPRequest) -> Bool, answering answer: LocalHTTPResponse) {
        held.arm(matches, answer)
    }

    /// Waits until the held request has arrived and waits itself; false when it did not come in time.
    func waitUntilHeld() async throws -> Bool {
        try await waitUntil { self.held.isWaiting }
    }

    func release() { held.release() }

    /// A computer: its info, the session list `sessions` (a JSON array), what `other` answers, else "not found".
    static func machine(
        sessions: Data, other: @escaping @Sendable (LocalHTTPRequest) -> LocalHTTPResponse? = { _ in nil }
    ) throws -> LateAnswerServer {
        let machine = try Fixtures.data("Machine", "macosWithClaude")
        return try LateAnswerServer { request in
            if request.path.hasPrefix("/v1/machine") { return json(machine) }
            if request.path.hasPrefix("/v1/sessions?") || request.path == "/v1/sessions" { return json(sessions) }
            return other(request) ?? json(#"{"error":{"code":"not_found","message":"no such route"}}"#, status: "404 Not Found")
        }
    }

    /// Starts this server and puts it into a sandbox as its one computer ("Studio"); it is stopped after `body`.
    @MainActor
    func inSandbox(_ body: (StoreSandbox, MachineEndpoint) async throws -> Void) async throws {
        defer { stop() }
        try await start()
        try await StoreSandbox.with { sandbox in
            try await body(sandbox, try sandbox.addBox(port: port, name: "Studio"))
        }
    }

    /// The same with a started model that is stopped after `body`.
    @MainActor
    func asStudio(_ body: (AppModel, MachineEndpoint) async throws -> Void) async throws {
        try await inSandbox { sandbox, endpoint in
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            defer { model.stop() }
            try await body(model, endpoint)
        }
    }

    /// Starts this server as the hub of a signed-in app that read it once and polls no more by itself.
    @MainActor
    func asHub(_ body: (AppModel) async throws -> Void) async throws {
        defer { stop() }
        try await start()
        try await StoreSandbox.with { sandbox in
            let link = HubLink(url: url)
            try sandbox.keychainTokens.save("token", HubIdentity.tokenID(hub: link.url))
            let model = AppModel(configuration: sandbox.configuration(hub: link))
            await model.start()
            model.stop()
            await model.pollHub()
            try await body(model)
            model.stop()
        }
    }

    /// A JSON answer.
    static func json(_ body: Data, status: String = "200 OK") -> LocalHTTPResponse {
        LocalHTTPResponse(status: status, body: body)
    }

    static func json(_ text: String, status: String = "200 OK") -> LocalHTTPResponse {
        json(Data(text.utf8), status: status)
    }
}

/// The one request a `LateAnswerServer` keeps waiting.
private final class HeldRequest: @unchecked Sendable {
    private let lock = NSLock()
    private let gate = DispatchSemaphore(value: 0)
    private var matches: (@Sendable (LocalHTTPRequest) -> Bool)?
    private var answer: LocalHTTPResponse?
    private var waiting = false

    var isWaiting: Bool { lock.withLock { waiting } }

    func arm(_ matches: @escaping @Sendable (LocalHTTPRequest) -> Bool, _ answer: LocalHTTPResponse) {
        lock.withLock {
            self.matches = matches
            self.answer = answer
        }
    }

    /// The held answer after `release()` for the matching request; nil for every other request.
    func take(_ request: LocalHTTPRequest) -> LocalHTTPResponse? {
        let taken = lock.withLock { () -> LocalHTTPResponse? in
            guard let matches, matches(request) else { return nil }
            self.matches = nil
            waiting = true
            return answer
        }
        guard let taken else { return nil }
        gate.wait()
        return taken
    }

    func release() {
        let wasWaiting = lock.withLock { () -> Bool in
            defer { waiting = false }
            return waiting
        }
        if wasWaiting { gate.signal() }
    }
}
