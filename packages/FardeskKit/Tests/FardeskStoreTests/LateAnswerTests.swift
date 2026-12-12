import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #340: an answer that arrives late, after the owner forgot its machine or after a newer answer, changes nothing:
/// no chat comes back from the dead, no live stream is closed, no notice about a machine that is gone.
@MainActor
struct LateAnswerTests {
    nonisolated private static let sessionID = "s1"

    /// A machine that answers its overview with an empty list and everything else with "not found".
    private static func emptyMachine() throws -> LateAnswerServer {
        try LateAnswerServer.machine(sessions: Data("[]".utf8))
    }

    /// A started model with `server` as its one machine ("Studio").
    private func model(_ server: LateAnswerServer, _ sandbox: StoreSandbox) async throws -> (AppModel, MachineEndpoint) {
        try await server.start()
        let endpoint = try sandbox.addBox(port: server.port, name: "Studio")
        let model = AppModel(configuration: sandbox.configuration())
        await model.start()
        return (model, endpoint)
    }

    @Test func aCatchUpThatAnswersAfterForgetBringsBackNoFeedAndNoFile() async throws {
        let server = try Self.emptyMachine()
        defer { server.stop() }
        try await StoreSandbox.with { sandbox in
            let (model, endpoint) = try await model(server, sandbox)
            let ref = SessionRef(machineID: endpoint.id, sessionID: Self.sessionID)
            model.feeds.markOpened(ref)
            server.hold({ $0.path.hasPrefix("/v1/sessions/\(Self.sessionID)/activity") }, answering: .init(body: try Fixtures.data("ActivityPage", "everyActivityKind")))

            model.catchUpOpenChats(on: endpoint.id)
            #expect(try await server.waitUntilHeld(), "the catch-up read reached the machine")
            model.removeMachine(id: endpoint.id)
            server.release()

            let cameBack = try await waitUntil(timeout: .seconds(2)) { await MainActor.run { model.feeds.boxCount > 0 } }
            model.flushFeeds()
            model.cacheWriter.flush()
            #expect(!cameBack && model.feeds.boxCount == 0, "the forgotten machine's chat is not in memory again")
            #expect(sandbox.cache.loadFeed(machineID: ref.machineID, sessionID: ref.sessionID) == nil, "and not on disk again")
            model.stop()
        }
    }

    @Test func aLateOverviewOfAForgottenMachineRaisesNoNotice() async throws {
        let server = try Self.emptyMachine()
        defer { server.stop() }
        try await StoreSandbox.with { sandbox in
            let (model, endpoint) = try await model(server, sandbox)
            let machine = try Fixtures.data("Machine", "macosWithClaude")
            server.hold({ $0.path.hasPrefix("/v1/machine") }, answering: LateAnswerServer.json(machine))
            #expect(model.notices[.list] == nil && model.lastError == nil)

            let refresh = Task { await model.refresh(machine: endpoint.id) }
            #expect(try await server.waitUntilHeld(), "the overview read reached the machine")
            model.removeMachine(id: endpoint.id)
            server.release()
            await refresh.value

            #expect(model.notices[.list] == nil && model.lastError == nil, "no notice about a machine that is gone: \(String(describing: model.notices[.list]))")
            model.stop()
        }
    }

    // MARK: Hub

    nonisolated private static let hubMachine = "Studio"

    nonisolated private static func hubAnswer(online: Bool) -> LocalHTTPResponse {
        let problem = online ? "null" : #""no answer""#
        return LateAnswerServer.json(#"{"hub":"Hub","checkedAt":"2026-11-25T09:30:00.000Z","machines":[{"name":"\#(hubMachine)","online":\#(online),"hub":true,"lastSeen":null,"latencyMs":1,"problem":\#(problem),"detail":null,"sessions":0,"waiting":0,"working":0}]}"#)
    }

    @Test func anOlderHubAnswerThatLandsLastKeepsTheNewerOnlineStateAndStream() async throws {
        let hub = try LateAnswerServer { _ in Self.hubAnswer(online: true) }
        defer { hub.stop() }
        try await hub.start()
        try await StoreSandbox.with { sandbox in
            let link = HubLink(url: hub.url)
            try sandbox.keychainTokens.save("token", HubIdentity.tokenID(hub: link.url))
            let model = AppModel(configuration: sandbox.configuration(hub: link))
            await model.start()
            model.stop()
            await model.pollHub()
            let machineID = HubIdentity.machineID(name: Self.hubMachine)
            #expect(model.streams[machineID] != nil, "the online member streams")

            hub.hold({ $0.path == "/v1/hub" }, answering: Self.hubAnswer(online: false))
            let older = Task { await model.pollHub() }
            #expect(try await hub.waitUntilHeld(), "the older poll reached the hub")
            await model.pollHub()
            hub.release()
            await older.value

            #expect(try model.state.machine(id: machineID).hubInfo?.online == true, "the newer answer stands")
            #expect(model.streams[machineID] != nil, "and the stream it keeps stays open")
            model.stop()
        }
    }
}
