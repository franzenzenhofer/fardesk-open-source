import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// 4.1.0 (#122, #123): STATES.md rows M1-M7 (a machine that is not fully online says why) and K1-K3 (the Coordinator button).
struct MachineReasonTests {
    private let endpoint = MachineEndpoint(name: "Studio", url: URL(string: "http://100.64.0.2:7777")!)
    private let now = Date(timeIntervalSince1970: 10_000)
    private let utc = TimeZone(identifier: "UTC")!

    private func online() throws -> MachineState {
        var machine = MachineState(endpoint: endpoint, now: now)
        machine.apply(.hello(machine: try Fixtures.machine(), sessions: []))
        return machine
    }

    private func hubSays(_ reason: HubReason?, online isOnline: Bool = false, in machine: MachineState? = nil) -> MachineState {
        var state = machine ?? MachineState(endpoint: endpoint, now: now)
        state.apply(hub: HubMachine(name: "Studio", online: isOnline, lastSeen: now.addingTimeInterval(-300), problem: isOnline ? nil : "p", reason: reason))
        return state
    }

    private func reason(_ machine: MachineState, tailscaleOnHere: Bool = true) -> OfflineReason? {
        OfflineReason(machine: machine, tailscaleIsOnHere: tailscaleOnHere, timeZone: utc, now: now)
    }

    // MARK: M1

    @Test func anOnlineMachineHasNoReasonAndNoHeaderWord() throws {
        let machine = try online()
        #expect(reason(machine) == nil)
        let presentation = MachinePresentation(machine: machine, now: now)
        #expect(presentation.headerWord == nil && presentation.state == .ok)
    }

    // MARK: M2

    @Test func theHubsSlowAnswerKeepsTheMachineOnlineAndSaysSlow() throws {
        var machine = try online()
        machine = hubSays(.slow, online: true, in: machine)
        let presentation = MachinePresentation(machine: machine, now: now)
        #expect(presentation.headerWord == "Slow" && presentation.statusLabel == "Slow")
        #expect(presentation.isOnline && !presentation.isDimmed && presentation.state == .inactive)
        let sheet = try #require(reason(machine))
        #expect(sheet.kind == .slow)
        #expect(sheet.text == "Studio answers slowly. It may be busy or on a weak network. Fardesk keeps trying.")
        #expect(!sheet.offersPairAgain)
    }

    @Test func aFirstTimeOutOfAnOnlineMachineInDirectModeIsSlowTheSecondIsOffline() throws {
        var machine = try online()
        machine.markFailed(by: FardeskAPIError.transport(URLError(.timedOut)), now: now)
        #expect(machine.connection == .online && machine.reason == .slow)
        #expect(MachinePresentation(machine: machine, now: now).headerWord == "Slow")
        machine.markFailed(by: FardeskAPIError.transport(URLError(.timedOut)), now: now)
        #expect(machine.connection == .offline(lastSeen: machine.lastSeen ?? now))
        #expect(machine.reason == .notReachable)
    }

    @Test func aMachineThatAnswersAgainIsNoLongerSlow() throws {
        var machine = try online()
        machine.markFailed(by: FardeskAPIError.transport(URLError(.timedOut)), now: now)
        machine.apply(.hello(machine: try Fixtures.machine(), sessions: []))
        #expect(machine.reason == nil && reason(machine) == nil)
    }

    // MARK: M3

    @Test func withTailscaleOffOnThisDeviceEveryOfflineMachineSaysSo() {
        let machine = hubSays(.notReachable)
        let sheet = reason(machine, tailscaleOnHere: false)
        #expect(sheet?.kind == .tailscaleOffHere)
        #expect(sheet?.text == "Tailscale is off on this \(PairingDevice.current.noun), and Fardesk needs it. Open the Tailscale app, turn it on and come back.")
        #expect(MachinePresentation(machine: machine, now: now).headerWord == "Offline")
    }

    // MARK: M4

    @Test func theHubSeesNoAnswerAtAllAsNotReachable() {
        let machine = hubSays(.notReachable)
        let sheet = reason(machine)
        #expect(sheet?.kind == .notReachable)
        #expect(sheet?.text == "Studio does not answer. It may be asleep, off or without Tailscale.")
        let presentation = MachinePresentation(machine: machine, now: now)
        #expect(presentation.headerWord == "Offline" && presentation.offlineSinceLabel == "since 5m")
    }

    @Test func theHubsOwnTailscaleViewMakesItNotOnTailscale() {
        let machine = hubSays(.notOnTailscale)
        let sheet = reason(machine)
        #expect(sheet?.kind == .notOnTailscale)
        #expect(sheet?.text == "Studio is not on Tailscale. It may be asleep or off. On that computer, turn Tailscale on.")
        let presentation = MachinePresentation(machine: machine, now: now)
        #expect(presentation.headerWord == "Offline" && presentation.offlineSinceLabel == "since 5m")
        #expect(reason(machine, tailscaleOnHere: false)?.kind == .tailscaleOffHere)
    }

    @Test func directModeTimeOutOnAnOfflineMachineIsNotReachable() {
        var machine = MachineState(endpoint: endpoint, now: now)
        machine.markFailed(by: FardeskAPIError.transport(URLError(.timedOut)), now: now)
        #expect(reason(machine)?.kind == .notReachable)
    }

    // MARK: M5

    @Test func aRefusedConnectionIsTheDaemonNotRunning() {
        let hub = hubSays(.daemonNotRunning)
        #expect(reason(hub)?.kind == .daemonNotRunning)
        #expect(reason(hub)?.text == "Fardesk is not running on Studio. Run `fardeskd status` on that computer.")
        var direct = MachineState(endpoint: endpoint, now: now)
        direct.markFailed(by: FardeskAPIError.transport(URLError(.cannotConnectToHost)), now: now)
        #expect(reason(direct)?.kind == .daemonNotRunning)
        #expect(MachinePresentation(machine: direct, now: now).headerWord == "Offline")
    }

    // MARK: M6

    @Test func aRefusedTokenSaysPairAgainInOrange() throws {
        var direct = MachineState(endpoint: endpoint, now: now)
        direct.markFailed(by: MachineAccessError.notLoggedIn(machine: "Studio"), now: now)
        let sheet = try #require(reason(direct))
        #expect(sheet.kind == .refused && sheet.offersPairAgain)
        #expect(sheet.text == "Studio no longer accepts this device. Pair again: run `fardeskd pair` on that computer. \(TailscaleRequirement.pairAnotherDeviceHint)")
        let presentation = MachinePresentation(machine: direct, now: now)
        #expect(presentation.headerWord == "Pair again" && presentation.state == .needsYou)
        #expect(MachinePresentation(machine: hubSays(.refused), now: now).headerWord == "Pair again")
        #expect(reason(hubSays(.refused))?.kind == .refused)
    }

    // MARK: M7

    @Test func noReasonKnownSaysSinceWhenAndWhatToCheck() {
        let machine = hubSays(.unknown)
        let sheet = reason(machine)
        #expect(sheet?.kind == .unknown)
        #expect(sheet?.text == "No answer from Studio since 02:41. Check that the computer is awake and runs Tailscale.")
        var never = MachineState(endpoint: endpoint, now: now)
        never.restore(MachineSnapshot(machineID: endpoint.id, machine: nil, sessions: [], lastSeen: nil))
        #expect(reason(never)?.text.hasPrefix("No answer from Studio so far.") == true)
    }

    @Test func aValueOfANewerHubReadsAsUnknown() throws {
        let body = Data(#"{"name":"Studio","online":false,"hub":false,"lastSeen":null,"latencyMs":null,"problem":"p","detail":null,"reason":"a-newer-reason","sessions":0,"waiting":0,"working":0}"#.utf8)
        let info = try FardeskJSON.makeDecoder().decode(HubMachine.self, from: body)
        #expect(info.reason == .unknown)
    }

    @Test func connectingBecomesNoAnswerAfterTenSeconds() {
        let machine = MachineState(endpoint: endpoint, now: now)
        #expect(MachinePresentation(machine: machine, now: now.addingTimeInterval(9)).headerWord == "Connecting")
        #expect(MachinePresentation(machine: machine, now: now.addingTimeInterval(10)).headerWord == "No answer")
    }

    // MARK: K1-K3

    @Test func k1TheHubIsOnlineAndTheCoordinatorEnabled() throws {
        let button = CoordinatorPresentation.button(machines: [try online()], tailscaleIsOn: { true })
        #expect(button == .available && button?.showsDot == false)
    }

    @Test func k2TheCoordinatorIsOffOnTheHub() throws {
        var machine = MachineState(endpoint: endpoint, now: now)
        let off = try Fixtures.decode(Machine.self, "Machine", "linuxWithoutClaude")
        machine.apply(.hello(machine: off, sessions: []))
        let button = CoordinatorPresentation.button(machines: [machine], tailscaleIsOn: { true })
        #expect(button == .off(hubName: machine.shownName) && button?.showsDot == true)
        #expect(CoordinatorPresentation.offSheetText(hubName: "Studio")
            == "The Coordinator is turned off on Studio: its config.json says \"coordinator.enabled\": false. Remove that line there and restart fardeskd to have it back.")
    }

    @Test func k3TheHubIsOfflineAndTheTapShowsItsReason() {
        let machine = hubSays(.daemonNotRunning)
        let button = CoordinatorPresentation.button(machines: [machine], tailscaleIsOn: { true })
        guard case .hubOffline(let sheet) = button else {
            Issue.record("expected hubOffline, got \(String(describing: button))")
            return
        }
        #expect(sheet.kind == .daemonNotRunning && button?.showsDot == true)
        let tailscaleOff = CoordinatorPresentation.button(machines: [machine], tailscaleIsOn: { false })
        guard case .hubOffline(let here) = tailscaleOff else {
            Issue.record("expected hubOffline")
            return
        }
        #expect(here.kind == .tailscaleOffHere)
    }

    @Test func noMachineNoButton() {
        #expect(CoordinatorPresentation.button(machines: [], tailscaleIsOn: { true }) == nil)
    }
}
