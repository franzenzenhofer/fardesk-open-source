import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// A real local HTTP server that plays a hub: `GET /v1/hub` answers with one online machine, or fails while it is "down".
private final class FlakyHub: @unchecked Sendable {
    static let machineName = "Studio"
    private final class Switch: @unchecked Sendable {
        private let lock = NSLock()
        private var value = false
        var isOn: Bool {
            get { lock.withLock { value } }
            set { lock.withLock { value = newValue } }
        }
    }

    private let downSwitch = Switch()
    private let server: LocalHTTPServer

    init() throws {
        let hubBody = Data(#"{"hub":"Hub","checkedAt":"2026-11-25T09:30:00.000Z","machines":[{"name":"\#(FlakyHub.machineName)","online":true,"hub":true,"lastSeen":null,"latencyMs":1,"problem":null,"detail":null,"sessions":0,"waiting":0,"working":0}]}"#.utf8)
        let failure = LocalHTTPResponse(status: "503 Service Unavailable", body: Data(#"{"error":{"code":"unavailable","message":"down"}}"#.utf8))
        let switchOn = downSwitch
        server = try LocalHTTPServer { _ in switchOn.isOn ? failure : LocalHTTPResponse(body: hubBody) }
    }

    var down: Bool {
        get { downSwitch.isOn }
        set { downSwitch.isOn = newValue }
    }

    var link: HubLink { HubLink(url: URL(string: "http://127.0.0.1:\(server.port)")!) }

    func start() async throws { try await server.start() }
    func stop() { server.stop() }
}

/// Owner on a weak mobile link (2026-11-28 on): a hub that fails for a few seconds changes nothing on screen;
/// one that keeps failing past the grace shows the banner and the machines offline.
@MainActor
struct HubGraceTests {
    private var machineID: UUID { HubIdentity.machineID(name: FlakyHub.machineName) }
    private static let grace = AppModelConfiguration.defaultHubFailureGrace

    /// A model in hub mode against `hub`, with the hub's one machine online, then stopped so only manual polls run.
    private func model(_ hub: FlakyHub, _ sandbox: StoreSandbox, grace: TimeInterval) async throws -> AppModel {
        try await hub.start()
        try sandbox.keychainTokens.save("token", HubIdentity.tokenID(hub: hub.link.url))
        let model = AppModel(configuration: sandbox.configuration(hub: hub.link, hubFailureGrace: grace))
        await model.start()
        model.stop()
        await model.pollHub()
        model.apply(.hello(machine: try Fixtures.machine(), sessions: []), from: machineID)
        #expect(try model.state.machine(id: machineID).isOnline)
        #expect(model.hubStatus == .reachable)
        return model
    }

    @Test func theDefaultsAreTwelveSecondsAndThirtySeconds() {
        #expect(AppModelConfiguration.defaultHubPollTimeout == 12)
        #expect(AppModelConfiguration.defaultHubFailureGrace == 30)
        #expect(AppModelConfiguration.defaultOfflineProbeTimeout == 6)
        #expect(FardeskAPI.sendTimeout == 30)
    }

    @Test func failuresWithinTheGraceKeepTheLastKnownStateAndRecordTheWaitOnce() async throws {
        let hub = try FlakyHub()
        defer { hub.stop() }
        try await StoreSandbox.with { sandbox in
            let model = try await model(hub, sandbox, grace: Self.grace)
            hub.down = true
            for _ in 0..<3 { await model.pollHub() }
            #expect(try model.state.machine(id: machineID).isOnline, "the machine stays online during the grace")
            #expect(model.hubStatus == .reachable && model.hubBannerText == nil && model.connectivityBanner == nil)
            let waits = model.configuration.telemetry.pending.filter { $0.area == "hub" && $0.message.hasPrefix("the hub did not answer, waiting") }
            #expect(waits.count == 1, "once per run of failures, not once per poll")
            #expect(model.hubFailureRun?.failures == 3)
        }
    }

    /// A model whose hub just went down, after one failed poll that starts a run.
    private func withHubDown(_ body: @MainActor (FlakyHub, AppModel) async throws -> Void) async throws {
        let hub = try FlakyHub()
        defer { hub.stop() }
        try await StoreSandbox.with { sandbox in
            let model = try await model(hub, sandbox, grace: Self.grace)
            hub.down = true
            await model.pollHub()
            try await body(hub, model)
        }
    }

    /// Makes the run of failures older than the grace. Its age is set, not waited for: with a short real grace one slow
    /// poll on a loaded machine was already past it.
    private func outlastGrace(_ model: AppModel) throws {
        let failures = try #require(model.hubFailureRun).failures
        var run = HubFailureRun(startedAt: Date().addingTimeInterval(-Self.grace - 1))
        for _ in 0..<failures { run.recordFailure() }
        model.hubFailureRun = run
    }

    @Test func aHubThatKeepsFailingPastTheGraceShowsTheBannerAndTheMachinesOffline() async throws {
        try await withHubDown { _, model in
            #expect(model.hubStatus == .reachable, "the first failure is inside the grace")
            try outlastGrace(model)
            await model.pollHub()
            #expect(model.hubStatus?.isUnreachable == true)
            #expect(model.hubBannerText?.hasPrefix("Could not reach the hub") == true)
            #expect(!(try model.state.machine(id: machineID).isOnline))
            #expect(model.connectivityBanner != nil, "the no-machine-answers banner follows once every machine is offline")
            let outage = model.configuration.telemetry.pending.first { $0.message.hasPrefix("the hub does not answer: ") }
            #expect(outage != nil, "the outage event is written when the grace runs out")
        }
    }

    @Test func anAnswerEndsTheRunSoTheNextFailureStartsTheGraceAgain() async throws {
        try await withHubDown { hub, model in
            try outlastGrace(model)
            hub.down = false
            await model.pollHub()
            #expect(model.hubFailureRun == nil && model.hubStatus == .reachable)
            hub.down = true
            await model.pollHub()
            #expect(model.hubStatus == .reachable, "a new failure is a new run: the old failure does not count")
            #expect(try model.state.machine(id: machineID).isOnline)
            #expect(model.hubFailureRun?.failures == 1)
        }
    }
}
