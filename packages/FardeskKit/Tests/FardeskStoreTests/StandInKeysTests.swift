import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// When this device asks the hub for its keys at the stand-ins, and which answers count. A device without a key could not go
/// on while the hub is away.
@MainActor
struct StandInKeysTests {
    private nonisolated static let path = "/v1/hub/stand-in-keys"
    private nonisolated static let standIn = "http://127.0.0.1:10"
    private nonisolated static let withKey = #"{"standIns":[{"name":"Studio","url":"\#(standIn)","token":"key-1"}],"refused":[]}"#

    /// A hub with the stand-in "Studio"; its first answer about the keys is `first`, every later one brings the key.
    private func withHub(first: String, status: String = "200 OK", _ body: @MainActor (AppModel, LateAnswerServer) async throws -> Void) async throws {
        let state = #"{"hub":"Linux","checkedAt":"2026-12-23T09:00:00.000Z","machines":[],"standIns":[{"name":"Studio","url":"\#(Self.standIn)"}]}"#
        let server = try LateAnswerServer { request in
            switch request.path {
            case "/v1/hub": LateAnswerServer.json(state)
            case Self.path: LateAnswerServer.json(Self.withKey)
            default: LateAnswerServer.json(#"{"error":{"code":"not_found","message":"no such route"}}"#, status: "404 Not Found")
            }
        }
        try await server.asHub { model in
            model.applyHub(HubState(hub: "Linux", checkedAt: Date(), machines: [HubMachine(name: "Studio", online: true, hub: false)]))
            server.hold({ $0.path == Self.path }, answering: LateAnswerServer.json(first, status: status))
            try await body(model, server)
        }
    }

    private func key(_ model: AppModel) throws -> String? { try model.configuration.tokens.load(HubIdentity.tokenID(hub: URL(string: Self.standIn)!)) }
    private func asked(_ server: LateAnswerServer) -> Int { server.requests.count { $0.path == Self.path } }

    /// The hub with a deadline no busy test run reaches: a timeout is an answer of its own.
    private func hub(_ model: AppModel) throws -> FardeskAPI { try model.access.api(for: try #require(model.access.hubEndpoint), timeout: 60) }

    /// Asks once; the held answer comes after `meanwhile`.
    private func ask(_ model: AppModel, _ server: LateAnswerServer, meanwhile: () throws -> Void = {}) async throws {
        let api = try hub(model)
        let fetch = Task { await model.fetchStandInKeys(api) }
        #expect(try await server.waitUntilHeld())
        try meanwhile()
        server.release()
        await fetch.value
    }

    private func askAgain(_ model: AppModel) async throws {
        await model.fetchStandInKeys(try hub(model))
    }

    @Test func aStandInThatDidNotAnswerTheHubIsAskedAgain() async throws {
        try await withHub(first: #"{"standIns":[],"refused":[]}"#) { model, server in
            try await ask(model, server)
            #expect(try key(model) == nil)
            try await askAgain(model)
            #expect(try key(model) == "key-1")
            try await askAgain(model)
            #expect(asked(server) == 2, "a key that is here is not asked for again")
        }
    }

    /// The regular look and a pull to refresh meet: a second order would end the key the first one brings.
    @Test func twoLooksAtOnceOrderOneKey() async throws {
        try await withHub(first: Self.withKey) { model, server in
            let api = try hub(model)
            let first = Task { await model.fetchStandInKeys(api) }
            #expect(try await server.waitUntilHeld())
            try await askAgain(model)
            server.release()
            await first.value
            #expect(asked(server) == 1)
            #expect(try key(model) == "key-1")
        }
    }

    @Test(arguments: ["rate_limited", "tailscale_unavailable", "internal"])
    func aHubThatCannotNowIsAskedAgain(code: String) async throws {
        try await withHub(first: #"{"error":{"code":"\#(code)","message":"not now"}}"#, status: "503 Service Unavailable") { model, server in
            try await ask(model, server)
            try await askAgain(model)
            #expect(try key(model) == "key-1")
        }
    }

    @Test func anOlderHubWithoutKeysIsAskedOnce() async throws {
        try await withHub(first: #"{"error":{"code":"not_found","message":"no such route"}}"#, status: "404 Not Found") { model, server in
            try await ask(model, server)
            try await askAgain(model)
            #expect(asked(server) == 1)
        }
    }

    @Test func aStandInThatRefusesThisDeviceIsAskedOnce() async throws {
        try await withHub(first: #"{"standIns":[],"refused":["Studio"]}"#) { model, server in
            try await ask(model, server)
            try await askAgain(model)
            #expect(asked(server) == 1)
            #expect(try key(model) == nil)
        }
    }

    @Test func aLateAnswerForAnOldLoginCountsForNothing() async throws {
        try await withHub(first: #"{"standIns":[{"name":"Studio","url":"http://127.0.0.1:10","token":"old-key"}],"refused":[]}"#) { model, server in
            try await ask(model, server) { try model.configuration.tokens.save("new-login", HubIdentity.tokenID(hub: server.url)) }
            #expect(try key(model) == nil)
            try await askAgain(model)
            #expect(try key(model) == "key-1", "the new login gets its own key")
        }
    }
}
