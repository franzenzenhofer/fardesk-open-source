import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

private let link = "fardesk://pair?d=abc"
private let later = Date(timeIntervalSince1970: 1_000_120)
private let now = Date(timeIntervalSince1970: 1_000_000)

@Suite struct PairOtherDevicePhaseTests {
    @Test func anOpenWindowStaysOnScreenAndCountsDown() {
        let phase = PairOtherDevicePhase.after(PairWindowStatus(state: .open, expiresAt: later), link: link, expiresAt: later)
        #expect(phase == .showing(link: link, expiresAt: later))
        #expect(phase.secondsLeft(at: now) == 120)
        #expect(phase.secondsLeft(at: later.addingTimeInterval(5)) == 0)
        #expect(PairOtherDevicePhase.countdownText(seconds: 119) == "1:59")
        #expect(PairOtherDevicePhase.countdownText(seconds: 5) == "0:05")
        #expect(!phase.isFinished)
        #expect(PairOtherDevicePhase.opening.secondsLeft(at: now) == nil)
    }

    @Test func aPairedDeviceIsNamed() {
        let paired = PairedDevice(deviceName: "Office iPad", deviceId: "dev_1")
        let phase = PairOtherDevicePhase.after(PairWindowStatus(state: .paired, paired: paired), link: link, expiresAt: later)
        #expect(phase == .paired(deviceName: "Office iPad"))
        #expect(phase.isFinished)
        #expect(PairOtherDevicePhase.after(PairWindowStatus(state: .paired), link: link, expiresAt: later) == .paired(deviceName: "A device"))
    }

    @Test func everyOtherEndSaysWhyAndHidesTheCode() {
        for state in [PairWindowState.locked, .expired, .abandoned, .closed, .cancelled, .none, .unknown] {
            let phase = PairOtherDevicePhase.after(PairWindowStatus(state: state), link: link, expiresAt: later)
            guard case .ended(let sentence) = phase else {
                Issue.record("\(state) did not end the window")
                continue
            }
            #expect(!sentence.isEmpty && !sentence.contains("fardesk://"))
            #expect(phase.isFinished)
        }
    }

    @Test func aNewerStateNameReadsAsUnknown() throws {
        let status = try FardeskJSON.makeDecoder().decode(PairWindowStatus.self, from: Data(#"{"state":"revoked","expiresAt":null,"paired":null}"#.utf8))
        #expect(status.state == .unknown)
    }

    @Test func theWindowIdIsTheHexSha256OfTheCode() {
        // sha256 of the code, from shasum, which is what the daemon computes in windowIdOf.
        let result = PairCodeResult(code: "Zk3vQ9mT2xLp7WcR5nYb8HdJ4sGfA1uEoIq6VtXzNaM", expiresAt: later)
        #expect(result.windowID == "913f47fb0da1a14d3ef49d21230f2df222b22a8871b1cd143ddd3463060153c9")
    }
}

@Suite(.enabled(if: DaemonCapabilities.hasAuth, DaemonCapabilities.authSkipReason))
@MainActor
struct PairOtherDeviceE2ETests {
    private func pairedAPI(_ daemon: TestDaemon, name: String, access: MachineAccess) async throws -> FardeskAPI {
        let text = try await PairingLinks.make(for: daemon, name: "box")
        let token = try await PairingExchange.token(for: PairingLink.parse(text), deviceName: name, access: access)
        return FardeskAPI(baseURL: daemon.url, token: token, timeout: 5)
    }
    /// Runs `body` with a started session on a paired device that shows its code, the code's parsed link, the daemon
    /// and the device's access; the sandbox and the daemon end after it.
    private func withShownCode(
        _ body: @MainActor (PairOtherDeviceSession, PairingPayload, TestDaemon, MachineAccess) async throws -> Void
    ) async throws {
        try await StoreSandbox.with { sandbox in
            try await TestDaemon.with { daemon in
                let access = MachineAccess(tokens: sandbox.keychainTokens, timeout: 5)
                let session = PairOtherDeviceSession(api: try await pairedAPI(daemon, name: "Laptop", access: access), pollInterval: .milliseconds(50))
                session.start()
                try await waitForPhase(session) { if case .showing = $0 { true } else { false } }
                guard case .showing(let shown, _) = session.phase else { return }
                try await body(session, try PairingLink.parse(shown), daemon, access)
            }
        }
    }

    @Test func aPairedDeviceShowsACodeThatPairsAnotherDevice() async throws {
        try await withShownCode { session, payload, daemon, access in
            #expect(payload.url == daemon.url)
            let second = try await PairingExchange.token(for: payload, deviceName: "Second Phone", access: access)
            #expect(!second.isEmpty)
            try await waitForPhase(session) { $0.isFinished }
            #expect(session.phase == .paired(deviceName: "Second Phone"))
            await session.stop()
        }
    }

    @Test func stoppingTheSessionClosesTheWindowSoItsCodeNoLongerPairs() async throws {
        try await withShownCode { session, payload, _, access in
            await session.stop()
            await #expect(throws: FardeskAPIError.self) {
                _ = try await PairingExchange.token(for: payload, deviceName: "Late", access: access)
            }
        }
    }
}
