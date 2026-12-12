import FardeskClient
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

private let relayURL = URL(string: "https://relay.example.com")!

private func setup(token: String = "ab12", environment: APNsEnvironment = .sandbox, relay: URL = relayURL) -> RelaySetup {
    RelaySetup(relayURL: relay, apnsToken: token, environment: environment, notifications: [.permission, .done], vault: RelayKeyVault(service: "unused"))
}

private let existing = RelayLink(
    machineID: UUID(), relayUrl: relayURL.absoluteString, relayId: "Zk3vQ9mT2xLp7WcR5nYb8H", sendSecret: String(repeating: "s", count: 43),
    key: String(repeating: "k", count: 43), apnsToken: "ab12", environment: .sandbox
)

private func machine(features: [String], pushMode: String?) throws -> Machine {
    let mode = pushMode.map { ",\"pushMode\":\"\($0)\"" } ?? ""
    let json = """
    {"contractVersion":4,"name":"Studio","hostname":"studio.local","os":"macos","version":"4.11.0","claudeVersion":null,"sessionsCount":0,
    "models":[],"ghosttyAutomation":"unknown","allowBypass":false,"coordinatorEnabled":false,"homes":[],"tailscale":{"state":"running"},
    "features":\(String(decoding: try JSONEncoder().encode(features), as: UTF8.self)),"update":null\(mode)}
    """
    return try JSONDecoder().decode(Machine.self, from: Data(json.utf8))
}

struct RelayPushPlanTests {
    @Test func aRegistrationIsReusedOnlyWhileRelayPushAddressAndEnvironmentStay() {
        #expect(RelayPushPlan.reusable(existing, for: setup()) == existing)
        #expect(RelayPushPlan.reusable(nil, for: setup()) == nil)
        #expect(RelayPushPlan.reusable(existing, for: setup(token: "cd34")) == nil)
        #expect(RelayPushPlan.reusable(existing, for: setup(environment: .production)) == nil)
        #expect(RelayPushPlan.reusable(existing, for: setup(relay: URL(string: "https://other.example.com")!)) == nil)
    }

    @Test func theRequestCarriesTheRegistrationTheKeyAndTheChosenNotifications() {
        let request = RelayPushPlan.request(for: existing, notifications: [.permission])
        #expect(request == PushRelayRequest(
            relayUrl: existing.relayUrl, relayId: existing.relayId, sendSecret: existing.sendSecret, key: existing.key, notifications: [.permission]
        ))
    }

    @Test func onlyAComputerInRelayModeWithTheFeatureUsesTheRelay() throws {
        #expect(RelayPushPlan.usesRelay(try machine(features: ["push-relay"], pushMode: "relay")))
        #expect(!RelayPushPlan.usesRelay(try machine(features: ["push-relay"], pushMode: "direct")))
        #expect(!RelayPushPlan.usesRelay(try machine(features: ["push-relay"], pushMode: "off")))
        #expect(!RelayPushPlan.usesRelay(try machine(features: ["push-relay"], pushMode: "carrier-pigeon")))
        #expect(!RelayPushPlan.usesRelay(try machine(features: [], pushMode: "relay")))
        #expect(!RelayPushPlan.usesRelay(try machine(features: ["push-relay"], pushMode: nil)))
        #expect(!RelayPushPlan.usesRelay(nil))
    }

    @Test func theReportSaysWhenEverythingWorked() {
        #expect(RelayReport(registered: ["Studio"]).succeeded)
        #expect(!RelayReport().succeeded)
        #expect(!RelayReport(registered: ["Studio"], failures: ["Laptop: no"]).succeeded)
    }

    @Test func theRelayAddressMustBeHttps() throws {
        #expect(throws: RelayAPIError.self) { try RelayAPI(baseURL: URL(string: "http://relay.example.com")!) }
        #expect(throws: RelayAPIError.self) { try RelayAPI(baseURL: URL(string: "http://127.0.0.1.example.com")!) }
        #expect(throws: RelayAPIError.self) { try RelayAPI(baseURL: URL(string: "ftp://127.0.0.1")!) }
        // A relay on this device itself may be plain http (the tests' stand-in, a local relay): nothing leaves the device.
        for local in ["http://127.0.0.1:8787", "http://localhost:8787", "http://[::1]:8787"] {
            #expect(RelayAPI.isAllowed(URL(string: local)!), "\(local)")
        }
        #expect(try RelayAPI(baseURL: relayURL).baseURL == relayURL)
        #expect(RelayAPIError.refused(status: 403).errorDescription?.contains("403") == true)
        #expect(RelayAPIError.transport("offline").errorDescription?.contains("offline") == true)
    }
}
