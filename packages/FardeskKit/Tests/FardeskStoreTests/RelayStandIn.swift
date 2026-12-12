import FardeskModels
import FardeskTestDaemon
import Foundation
import Security

/// A real local server that plays the push relay for the phone's tests (R09, R10): a register hands out a new relay id and send
/// secret, an unregister answers the status the test set (200 by default). `holdNextRegister` keeps the next register waiting until
/// `releaseRegister`. The app's requests are told from the test daemon's own unregisters by their User-Agent (URLSession sends one,
/// the daemon's Node client none).
final class RelayStandIn: @unchecked Sendable {
    private let server: LateAnswerServer
    private let answers: RelayAnswers

    private init(server: LateAnswerServer, answers: RelayAnswers) {
        self.server = server
        self.answers = answers
    }

    var url: URL { server.url }

    /// Starts a stand-in, runs `body`, and always stops it (a held register is let go first).
    static func with<Result: Sendable>(
        isolation: isolated (any Actor)? = #isolation, _ body: (RelayStandIn) async throws -> Result
    ) async throws -> Result {
        let answers = RelayAnswers()
        let relay = RelayStandIn(server: try LateAnswerServer { answers.answer($0) }, answers: answers)
        try await relay.server.start()
        defer { relay.server.stop() }
        return try await body(relay)
    }

    /// The status every unregister gets from now on (403 and 410: gone already; 503: try later).
    func answerUnregister(with status: Int) { answers.setUnregisterStatus(status) }

    /// The next register gets this status instead of a registration.
    func failNextRegister(with status: Int) { answers.failNextRegister(status) }

    /// The next register waits until `releaseRegister`, then answers this registration.
    func holdNextRegister() -> RelayStandInRegistration {
        let registration = RelayStandInRegistration.new()
        server.hold({ $0.path == "/v1/register" }, answering: RelayAnswers.json(registration.body))
        return registration
    }

    func waitUntilRegisterHeld() async throws -> Bool { try await server.waitUntilHeld() }
    func releaseRegister() { server.release() }

    /// How many registers reached the relay.
    var registerCount: Int { server.requests.count { $0.path == "/v1/register" } }

    /// The relay ids the app (not a computer) asked the relay to unregister, in order, with repeats.
    var appUnregisters: [String] {
        server.requests.filter { $0.path == "/v1/unregister" && $0.headers["user-agent"] != nil }.compactMap(Self.relayId)
    }

    private static func relayId(_ request: LocalHTTPRequest) -> String? {
        (try? JSONSerialization.jsonObject(with: request.body) as? [String: Any])?["relayId"] as? String
    }
}

/// One registration the stand-in hands out: ids in the relay's shapes (22 and 43 base64url characters).
struct RelayStandInRegistration: Sendable {
    let relayId: String
    let sendSecret: String

    static func new() -> RelayStandInRegistration {
        let letters = UUID().uuidString.replacingOccurrences(of: "-", with: "")
        return RelayStandInRegistration(relayId: String(letters.prefix(22)), sendSecret: String((letters + letters).prefix(43)))
    }

    var body: String { #"{"relayId":"\#(relayId)","sendSecret":"\#(sendSecret)"}"# }
}

/// What the stand-in answers, changed by the test while requests come in.
private final class RelayAnswers: @unchecked Sendable {
    private let lock = NSLock()
    private var unregisterStatus = 200
    private var registerFailures: [Int] = []

    func setUnregisterStatus(_ status: Int) { lock.withLock { unregisterStatus = status } }
    func failNextRegister(_ status: Int) { lock.withLock { registerFailures.append(status) } }

    func answer(_ request: LocalHTTPRequest) -> LocalHTTPResponse {
        switch request.path {
        case "/v1/register":
            let failure = lock.withLock { registerFailures.isEmpty ? nil : registerFailures.removeFirst() }
            if let failure { return Self.status(failure) }
            return Self.json(RelayStandInRegistration.new().body)
        case "/v1/unregister":
            return Self.status(lock.withLock { unregisterStatus })
        default:
            return Self.status(404)
        }
    }

    static func json(_ text: String) -> LocalHTTPResponse { LocalHTTPResponse(body: Data(text.utf8)) }

    static func status(_ code: Int) -> LocalHTTPResponse {
        let body = code == 200 ? #"{"ok":true}"# : #"{"error":"\#(code)"}"#
        return LocalHTTPResponse(status: "\(code) \(HTTPURLResponse.localizedString(forStatusCode: code))", body: Data(body.utf8))
    }
}

extension RelayKeyVault {
    /// A vault of its own for one test (a REAL keychain service); `deleteEverything` empties it afterwards.
    static func forTest() -> RelayKeyVault { RelayKeyVault(service: "fardesk.test.relay.\(UUID().uuidString)") }

    func deleteEverything() {
        SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service] as CFDictionary)
    }
}

extension TestDaemon {
    /// The relay registrations this computer holds (its push-relay.json), by relay id.
    func relayRegistrations() throws -> [String] {
        let file = stateDirectory.appending(path: "push-relay.json")
        guard FileManager.default.fileExists(atPath: file.path) else { return [] }
        struct Entry: Decodable { let relayId: String }
        struct File: Decodable { let devices: [Entry] }
        return try JSONDecoder().decode(File.self, from: Data(contentsOf: file)).devices.map(\.relayId)
    }
}
