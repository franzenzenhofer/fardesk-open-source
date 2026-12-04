import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #106: a pairing that fails leaves a secret-free report on the device, and the first successful connection delivers it.
@MainActor
@Suite(.enabled(if: DaemonCapabilities.hasAuth, DaemonCapabilities.authSkipReason))
struct PairingProblemTests {
    @Test func aFailedPairingIsQueuedSecretFreeAndDeliveredAfterTheNextSuccessfulPairing() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let app = AppModel(configuration: sandbox.configuration(telemetryInterval: 0.1))
                await app.start()
                let wrongCode = String(repeating: "x", count: 43)
                let wrongLink = try PairingLinks.make(url: daemon.url, name: "box", code: wrongCode)
                await app.pair(link: wrongLink)
                #expect(app.phase == .loggedOut)

                let queued = try #require(app.pairingProblems.first)
                #expect(app.pairingProblems.count == 1)
                #expect(queued.area == PairingProblem.area)
                #expect(queued.message.hasPrefix("Pairing failed at step: exchange the code"))
                #expect(queued.code?.isEmpty == false)
                let everything = PairingProblem.text(app.pairingProblems) + queued.message + (queued.code ?? "")
                for secret in [wrongLink, wrongCode, daemon.url.absoluteString, "\(daemon.url.port ?? 0)", TestDaemon.token] {
                    #expect(!everything.contains(secret), "the report must not hold \(secret)")
                }

                await app.pair(link: try await PairingLinks.make(for: daemon, name: "box"))
                #expect(app.phase == .ready)
                let delivered = try await waitUntil { await MainActor.run { app.pairingProblems.isEmpty } }
                #expect(delivered, "the first successful connection delivers the queued report")
                let stored = try await daemon.api(token: TestDaemon.token).telemetry().reports
                let arrived = try #require(stored.first { $0.id == queued.id })
                #expect(arrived.message == queued.message)
                app.stop()
            }
        }
    }

    @Test func aGarbledLinkAndAnUnreachableTailscaleAreReportedWithTheirStep() async throws {
        try await StoreSandbox.with { sandbox in
            let app = AppModel(configuration: sandbox.configuration())
            await app.start()
            await app.pair(link: "not a pairing link at all")
            #expect(app.pairingProblems.last?.message.hasPrefix("Pairing failed at step: read the link") == true)

            let off = AppModel(configuration: sandbox.configuration(tailscaleIsOn: { false }))
            await off.start()
            await off.pair(link: "fardesk://pair?d=secretsecretsecret")
            let problem = try #require(off.pairingProblems.last)
            #expect(problem.message == "Pairing failed at step: tailscale")
            #expect(!PairingProblem.text(off.pairingProblems).contains("secretsecretsecret"))
        }
    }

    @Test func theTextForSharingHasOneLinePerProblem() {
        let identity = TelemetryIdentity(appVersion: "4.11.0", build: "7", platform: "iOS 26.1")
        let older = PairingProblem.report(step: .tailscale, code: nil, identity: identity, at: Date(timeIntervalSince1970: 1_800_000_000))
        let newer = PairingProblem.report(step: .exchange, code: "NSURLErrorDomain -1004", identity: identity, at: Date(timeIntervalSince1970: 1_800_000_100))
        let lines = PairingProblem.text([newer, older]).split(separator: "\n")
        #expect(lines.count == 2)
        #expect(lines[0].contains("tailscale") && lines[1].contains("NSURLErrorDomain -1004"))
        #expect(lines[1].contains("Fardesk 4.11.0 (7) on iOS 26.1"))
    }
}
