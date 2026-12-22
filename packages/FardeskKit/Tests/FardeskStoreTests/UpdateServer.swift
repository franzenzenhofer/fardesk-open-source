import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// A real local HTTP server that plays the three lifeline routes of one machine (docs/VERSIONING.md, section 5):
/// `GET /v1/machine`, `GET /v1/update/package`, `POST /v1/machine/update`, and, when it has one, the package's signature
/// (`GET /v1/update/signature`, feature `signed-update`; without one it answers that route like an older daemon: no route).
/// After an install it reports the new version, or a failed update, like a daemon that restarted. Every request is recorded.
final class UpdateServer: @unchecked Sendable {
    enum Outcome: Sendable {
        case becomesNewer(String)
        /// Reports the new version while its update still runs: the installer has not finished yet.
        case arrivesStillRunning(String)
        case fails(String)
        case refuses
        /// Refuses the first install and takes the next one (a failed update that Fix it runs again).
        case refusesOnceThenBecomesNewer(String)
    }

    struct Posted: Sendable {
        let body: Data
        let sha256: String?
        let contentType: String?
        /// The X-Fardesk-Package-Signature header as sent; nil when none was sent.
        let signature: String?
    }

    private var server: LocalHTTPServer!
    private let lock = NSLock()
    private var version: String
    private var failure: String?
    private var running = false
    private let package: Data
    private let signature: Data?
    private let outcome: Outcome
    private var posts: [Posted] = []

    var port: UInt16 { server.port }
    var url: URL { URL(string: "http://127.0.0.1:\(port)")! }
    var posted: [Posted] { lock.withLock { posts } }
    var requestedPaths: [String] { server.requests.map { "\($0.method) \($0.path)" } }

    init(version: String, package: Data = Data(), signature: Data? = nil, outcome: Outcome = .refuses) throws {
        self.version = version
        self.package = package
        self.signature = signature
        self.outcome = outcome
        server = try LocalHTTPServer { [unowned self] request in self.answer(request) }
    }

    func start() async throws { try await server.start() }

    func stop() { server.stop() }

    private func answer(_ request: LocalHTTPRequest) -> LocalHTTPResponse {
        switch (request.method, request.path) {
        case ("GET", "/v1/machine"): return LocalHTTPResponse(body: machineJSON())
        case ("GET", "/v1/update/package"): return LocalHTTPResponse(contentType: "application/gzip", body: package)
        case ("GET", "/v1/update/signature") where signature != nil: return LocalHTTPResponse(body: signature ?? Data())
        case ("POST", "/v1/machine/update"): return install(request)
        default: return LocalHTTPResponse(status: "404 Not Found", body: Data(#"{"error":{"code":"not_found","message":"no route"}}"#.utf8))
        }
    }

    private func install(_ request: LocalHTTPRequest) -> LocalHTTPResponse {
        let posted = Posted(
            body: request.body, sha256: request.headers["x-fardesk-package-sha256"], contentType: request.headers["content-type"],
            signature: request.headers["x-fardesk-package-signature"]
        )
        let count = lock.withLock { posts.append(posted); return posts.count }
        let refused = LocalHTTPResponse(status: "400 Bad Request", body: Data(#"{"error":{"code":"invalid_request","message":"update refused"}}"#.utf8))
        switch outcome {
        case .becomesNewer(let next): lock.withLock { version = next }
        case .arrivesStillRunning(let next): lock.withLock { (version, running) = (next, true) }
        case .fails(let message): lock.withLock { failure = message }
        case .refuses: return refused
        case .refusesOnceThenBecomesNewer(let next):
            if count == 1 { return refused }
            lock.withLock { version = next }
        }
        return LocalHTTPResponse(body: Data(#"{"ok":true,"state":"running"}"#.utf8))
    }

    private func machineJSON() -> Data {
        let (current, failed, stillRunning) = lock.withLock { (version, failure, running) }
        let update = failed.map { #","update":{"state":"failed","message":"\#($0)"}"# } ?? #","update":{"state":"\#(stillRunning ? "running" : "idle")"}"#
        return Data(#"""
        {"contractVersion":4,"name":"Box","hostname":"box.example.com","os":"linux","version":"\#(current)",
         "claudeVersion":null,"sessionsCount":0,"models":[],"ghosttyAutomation":"unknown","allowBypass":true,
         "coordinatorEnabled":false,"homes":["main"],"tailscale":{"state":"running"},"features":["self-update"]\#(update)}
        """#.utf8)
    }
}

/// The hello a machine's stream starts with, reporting `version` (and the contract major).
func updateHello(_ version: String, contract: Int = 4) throws -> StreamEvent {
    let json = #"""
    {"type":"hello","sessions":[],"machine":{"contractVersion":\#(contract),"name":"Box","hostname":"box.example.com","os":"linux",
     "version":"\#(version)","claudeVersion":null,"sessionsCount":0,"models":[],"ghosttyAutomation":"unknown",
     "allowBypass":true,"coordinatorEnabled":false,"homes":["main"],"tailscale":{"state":"running"}}}
    """#
    return try FardeskJSON.makeDecoder().decode(StreamEvent.self, from: Data(json.utf8))
}

/// One machine of an update test: where it answers, the token the app holds for it, the version its hello reports.
struct UpdateRigMachine {
    let name: String
    let url: URL
    var token = "t0k"
    let version: String
}

/// A model with these machines, already stopped so only the test acts; the ids by machine name.
@MainActor
func makeUpdateRig(
    _ sandbox: StoreSandbox, _ machines: [UpdateRigMachine], configuration: AppModelConfiguration? = nil
) async throws -> (model: AppModel, ids: [String: UUID]) {
    var list = MachineList()
    var ids: [String: UUID] = [:]
    for machine in machines {
        let endpoint = MachineEndpoint(name: machine.name, url: machine.url)
        list.add(endpoint)
        try sandbox.keychainTokens.save(machine.token, endpoint.id)
        ids[machine.name] = endpoint.id
    }
    try sandbox.machinesFile.save(list)
    let model = AppModel(configuration: configuration ?? sandbox.configuration())
    await model.start()
    model.stop()
    for machine in machines { model.apply(try updateHello(machine.version), from: try #require(ids[machine.name])) }
    return (model, ids)
}
