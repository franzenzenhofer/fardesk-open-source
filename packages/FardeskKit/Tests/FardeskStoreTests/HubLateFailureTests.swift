import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #482: a hub poll that fails late, after a newer one answered or after the access was replaced, changes nothing.
@MainActor
struct HubLateFailureTests {
    nonisolated private static let list = #"{"hub":"Hub","checkedAt":"2026-11-25T09:30:00.000Z","machines":[{"name":"Studio","online":true,"hub":true,"lastSeen":null,"latencyMs":1,"problem":null,"detail":null,"sessions":0,"waiting":0,"working":0}]}"#

    private static func trouble(_ code: String, _ status: String) -> LocalHTTPResponse {
        LateAnswerServer.json(#"{"error":{"code":"\#(code)","message":"no"}}"#, status: status)
    }

    /// Holds an older poll that will answer `late`, lets `meanwhile` run, then releases it.
    private func afterALateAnswer(
        _ late: LocalHTTPResponse, meanwhile: (AppModel) async -> Void, check: (AppModel, UUID) throws -> Void
    ) async throws {
        let hub = try LateAnswerServer { _ in LateAnswerServer.json(Self.list) }
        try await hub.asHub { model in
            hub.hold({ $0.path == "/v1/hub" }, answering: late)
            let older = Task { await model.pollHub() }
            #expect(try await hub.waitUntilHeld(), "the older poll reached the hub")
            await meanwhile(model)
            hub.release()
            await older.value
            try check(model, HubIdentity.machineID(name: "Studio"))
        }
    }

    private func expectUntouched(_ model: AppModel, _ studio: UUID) throws {
        #expect(model.hubStatus == .reachable)
        #expect(model.hubFailureRun == nil)
        #expect(model.phase != .loggedOut)
        #expect(try model.state.machine(id: studio).hubInfo?.online == true)
        #expect(model.streams[studio] != nil, "the stream stays open")
    }

    @Test func anOlderFailureAfterANewerAnswerCountsForNothing() async throws {
        try await afterALateAnswer(
            Self.trouble("internal", "500 Internal Server Error"),
            meanwhile: { await $0.pollHub() },
            check: { try self.expectUntouched($0, $1) })
    }

    @Test(arguments: ["internal", "unauthorized"])
    func anyFailureOfAReplacedAccessCountsForNothing(_ code: String) async throws {
        try await afterALateAnswer(
            Self.trouble(code, code == "internal" ? "500 Internal Server Error" : "401 Unauthorized"),
            meanwhile: { model in
                model.rebuildAccess()
                await model.pollHub()
            },
            check: { try self.expectUntouched($0, $1) })
    }

    @Test func aRefusedLoginOfTheCurrentAccessStillActs() async throws {
        try await afterALateAnswer(
            Self.trouble("unauthorized", "401 Unauthorized"),
            meanwhile: { await $0.pollHub() },
            check: { model, _ in #expect(model.phase == .loggedOut) })
    }
}
