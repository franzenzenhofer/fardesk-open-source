import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #323: the first message of a new chat goes once the computer has the chat. Naming the chat and re-reading every
/// computer come after it: one slow computer elsewhere held the first message of a chat on another one.
@MainActor
struct NewChatFirstMessageTests {
    /// How long the slow computer takes to list its chats.
    private nonisolated static let laptopSeconds = 4.0

    private nonisolated static let notFound = LocalHTTPResponse(status: "404 Not Found", body: Data(#"{"error":{"code":"not_found","message":"no such route"}}"#.utf8))

    /// The committed machine fixture, with the feature "start-empty" when asked.
    private static func machine(startsEmpty: Bool) throws -> Data {
        let data = try Fixtures.data("Machine", "macosWithClaude")
        guard startsEmpty else { return data }
        var json = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        json["features"] = ((json["features"] as? [String]) ?? []) + [MachineFeature.startEmpty.rawValue]
        return try JSONSerialization.data(withJSONObject: json)
    }

    /// A computer that starts chats empty under the id the app picked and takes every message at once.
    private static func studio() throws -> LocalHTTPServer {
        let machine = try machine(startsEmpty: true)
        return try LocalHTTPServer { request in
            if request.method == "GET", request.path.hasPrefix("/v1/machine") { return LocalHTTPResponse(body: machine) }
            if request.method == "GET", request.path.hasPrefix("/v1/sessions") { return LocalHTTPResponse(body: Data("[]".utf8)) }
            if request.method == "POST", request.path == "/v1/sessions/new" {
                let asked = (try? JSONSerialization.jsonObject(with: request.body) as? [String: Any])?["sessionId"] as? String
                return LocalHTTPResponse(body: Data(#"{"sessionId":"\#(asked ?? "missing")"}"#.utf8))
            }
            if request.method == "POST", request.path.hasSuffix("/message") { return LocalHTTPResponse(body: Data(#"{"ok":true}"#.utf8)) }
            return notFound
        }
    }

    /// A computer that is there but lists its chats only after `laptopSeconds`.
    private static func slowLaptop() throws -> LocalHTTPServer {
        let machine = try machine(startsEmpty: false)
        return try LocalHTTPServer { request in
            if request.method == "GET", request.path.hasPrefix("/v1/machine") { return LocalHTTPResponse(body: machine) }
            guard request.method == "GET", request.path.hasPrefix("/v1/sessions") else { return notFound }
            Thread.sleep(forTimeInterval: laptopSeconds)
            return LocalHTTPResponse(body: Data("[]".utf8))
        }
    }

    @Test func theFirstMessageDoesNotWaitForASlowComputerElsewhere() async throws {
        let studio = try Self.studio()
        let laptop = try Self.slowLaptop()
        defer { studio.stop(); laptop.stop() }
        try await studio.start()
        try await laptop.start()
        try await StoreSandbox.with { sandbox in
            let endpoint = try sandbox.addBox(port: studio.port, name: "Studio")
            _ = try sandbox.addBox(port: laptop.port, name: "Laptop")
            let model = AppModel(configuration: sandbox.configuration(hubPollTimeout: 2 * Self.laptopSeconds, offlineProbeTimeout: 2 * Self.laptopSeconds))
            await model.start()
            // No stream here: one read of the Studio tells the model what it can do.
            await model.refresh(machine: endpoint.id)
            try #require(model.startsEmpty(on: endpoint.id), "the Studio starts chats empty")
            let ref = model.createChat(NewSessionRequest(cwd: "/work", prompt: nil, worktree: false, model: nil), on: endpoint.id)
            #expect(model.newChats[ref] == .creating)
            let started = ContinuousClock.now
            _ = await model.submit(OutgoingMessage(text: "First words"), to: ref)
            let sent = try await waitUntil(timeout: .seconds(Self.laptopSeconds / 2)) {
                studio.requests.contains { $0.method == "POST" && $0.path.hasSuffix("/message") }
            }
            print("NEW-CHAT first message reached the Studio after \(started.duration(to: .now))")
            #expect(sent, "the first message goes once the Studio has the chat, not after the Laptop listed its chats")
            model.stop()
        }
    }
}
