import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

struct ErrorTextTests {
    @Test func bareSystemTextsGetTheirDomainAndCode() {
        let unknown = NSError(domain: NSURLErrorDomain, code: -1, userInfo: [NSLocalizedDescriptionKey: "unknown error"])
        #expect(ErrorText.detail(unknown) == "unknown error (NSURLErrorDomain -1)")
        let empty = NSError(domain: "X", code: 7, userInfo: [NSLocalizedDescriptionKey: ""])
        #expect(ErrorText.detail(empty) == "X 7")
        #expect(ErrorText.detail(MachineAccessError.notLoggedIn(machine: "A")) == "Not logged in to A. Log in first.")
    }

    @Test func messageNamesMachineAndAction() {
        let unknown = NSError(domain: NSURLErrorDomain, code: -1, userInfo: [NSLocalizedDescriptionKey: "unknown error"])
        let text = ErrorText.message(machine: "Mac Studio M2", action: "load activity", error: unknown)
        #expect(text == "Mac Studio M2: could not load activity: unknown error (NSURLErrorDomain -1)")
        #expect(!text.hasPrefix("unknown error"))
    }

    @Test func cancellationIsRecognisedInEveryShape() {
        #expect(URLError(.cancelled).isCancellation)
        #expect(CancellationError().isCancellation)
        #expect(FardeskAPIError.transport(URLError(.cancelled)).isCancellation)
        #expect(!URLError(.timedOut).isCancellation)
        #expect(!FardeskAPIError.decoding("x").isCancellation)
    }
}

struct AlertGateTests {
    private let start = Date(timeIntervalSince1970: 1_000_000)

    private func admit(_ gate: inout AlertGate, _ message: String, showing: String?, now: Date) -> Bool {
        gate.admit(message, showing: showing, now: now)
    }

    @Test func onlyOneAlertAtATime() {
        var gate = AlertGate()
        #expect(admit(&gate, "A", showing: nil, now: start))
        #expect(!admit(&gate, "B", showing: "A", now: start))
        #expect(admit(&gate, "B", showing: nil, now: start))
    }

    @Test func theSameMessageIsNotRepeatedInsideTheWindow() {
        var gate = AlertGate()
        #expect(admit(&gate, "A", showing: nil, now: start))
        #expect(!admit(&gate, "A", showing: nil, now: start.addingTimeInterval(10)))
        #expect(admit(&gate, "A", showing: nil, now: start.addingTimeInterval(AlertGate.repeatWindow + 1)))
    }

    @Test func aRefusedMessageDoesNotResetTheWindow() {
        var gate = AlertGate()
        #expect(admit(&gate, "A", showing: nil, now: start))
        #expect(!admit(&gate, "B", showing: "A", now: start.addingTimeInterval(5)))
        #expect(!admit(&gate, "A", showing: nil, now: start.addingTimeInterval(30)))
    }
}

struct ConnectivityBannerTests {
    private func decide(_ connections: [ConnectionState], tailscale: Bool) -> ConnectivityBanner? {
        ConnectivityBanner.decide(connections: connections, tailscaleIsOn: { tailscale })
    }

    @Test func noMachineAnswersAndNoTailscaleOffersToTurnItOn() {
        let banner = decide([.offline(lastSeen: nil), .offline(lastSeen: nil)], tailscale: false)
        #expect(banner == .notOnTailscale)
        #expect(banner?.text == "Tailscale is off on this \(PairingDevice.current.noun).")
    }

    @Test func noMachineAnswersWithTailscaleOnSaysSo() {
        let banner = decide([.offline(lastSeen: nil)], tailscale: true)
        #expect(banner == .tailscaleOnButSilent)
        #expect(banner?.text == "No machine answers. In the Tailscale app, switch Tailscale off and on.")
    }

    @Test func anOutageIsReportedWhenItStartsAndWhenItEnds() {
        #expect(ConnectivityBanner.report(from: nil, to: .tailscaleOnButSilent)
            == "no machine answers: Tailscale on, no handshake (switch Tailscale off and on)")
        #expect(ConnectivityBanner.report(from: .tailscaleOnButSilent, to: nil)
            == "machines answer again after: Tailscale on, no handshake (switch Tailscale off and on)")
        #expect(ConnectivityBanner.report(from: .tailscaleOnButSilent, to: .notOnTailscale) == "no machine answers: Tailscale off")
        #expect(ConnectivityBanner.report(from: .notOnTailscale, to: nil, restarted: true)
            == "connecting again, banner hidden after: Tailscale off", "a restart is no answer")
        #expect(ConnectivityBanner.report(from: nil, to: nil) == nil)
        #expect(ConnectivityBanner.report(from: .notOnTailscale, to: .notOnTailscale) == nil)
    }

    @Test func oneMachineAnsweringMeansNoBanner() {
        #expect(decide([.offline(lastSeen: nil), .online, .offline(lastSeen: nil)], tailscale: false) == nil)
        #expect(decide([.loggedOut, .offline(lastSeen: nil)], tailscale: false) == nil)
    }

    @Test func stillConnectingOrNoMachinesMeansNoBanner() {
        #expect(decide([.connecting, .offline(lastSeen: nil)], tailscale: false) == nil)
        #expect(decide([], tailscale: false) == nil)
    }

    @Test func theProbeIsOnlyAskedWhenNothingAnswers() {
        var asked = false
        _ = ConnectivityBanner.decide(connections: [.online], tailscaleIsOn: { asked = true; return false })
        #expect(!asked)
    }

    @Test func theRealInterfaceProbeAnswersWithoutCrashing() {
        let first = TailscaleInterface.isUp()
        #expect(TailscaleInterface.isUp() == first)
    }

    @Test func cgnatRangeIsTailscalesAddressSpace() {
        func address(_ a: UInt32, _ b: UInt32, _ c: UInt32, _ d: UInt32) -> UInt32 { a << 24 | b << 16 | c << 8 | d }
        #expect(TailscaleInterface.isCGNAT(address(100, 64, 0, 1)))
        #expect(TailscaleInterface.isCGNAT(address(100, 121, 97, 43)))
        #expect(TailscaleInterface.isCGNAT(address(100, 127, 255, 255)))
        #expect(!TailscaleInterface.isCGNAT(address(100, 63, 255, 255)))
        #expect(!TailscaleInterface.isCGNAT(address(100, 128, 0, 0)))
        #expect(!TailscaleInterface.isCGNAT(address(192, 168, 1, 2)))
    }
}

@MainActor
struct SingleMachineModeTests {
    private func addDead(_ name: String, port: Int = 9, to sandbox: StoreSandbox) throws -> MachineEndpoint {
        let dead = MachineEndpoint(name: name, url: URL(string: "http://127.0.0.1:\(port)")!)
        var list = try sandbox.machinesFile.load()
        list.add(dead)
        try sandbox.machinesFile.save(list)
        try sandbox.keychainTokens.save("x", dead.id)
        return dead
    }

    private func settled(_ model: AppModel, _ ids: [UUID]) async throws {
        let done = try await waitUntil {
            await MainActor.run { ids.allSatisfy { if case .offline? = (try? model.state.machine(id: $0))?.connection { true } else { false } } }
        }
        #expect(done)
    }

    @Test func twoDeadMachinesNeverAlertAndTheLiveOneWorksFully() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let deadA = try addDead("Dead A", to: sandbox)
                let deadB = try addDead("Dead B", port: 1, to: sandbox)
                let (model, live) = try await readyModel(daemon, sandbox)
                try await settled(model, [deadA.id, deadB.id])
                await model.refresh()
                let session = SessionRef(machineID: live.id, sessionID: SeedSession.editsSessionID)
                await model.openSession(session)
                #expect(!(model.feeds.feed(for: SessionRef(machineID: live.id, sessionID: session.sessionID)).activities.isEmpty))
                #expect(await model.mute(true, session))
                #expect(await model.recentFolders(on: live.id) != nil)
                #expect(model.lastError == nil)
                #expect(model.connectivityBanner == nil)
                model.stop()
            }
        }
    }

    @Test func actionsOnADeadMachineFailQuietly() async throws {
        try await StoreSandbox.with { sandbox in
            let dead = try addDead("Dead A", to: sandbox)
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            try await settled(model, [dead.id])
            let ref = SessionRef(machineID: dead.id, sessionID: "s")
            #expect(await !model.send("hi", to: ref))
            await model.openSession(ref)
            #expect(await model.recentFolders(on: dead.id) == nil)
            #expect(model.lastError == nil)
            #expect(ErrorText.message(machine: "Dead A", action: "x", error: URLError(.timedOut)).hasPrefix("Dead A:"))
            model.stop()
        }
    }

    @Test func aUserActionOnAReachableMachineThatDropsSaysSoInItsSessionNotInAnAlert() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint) = try await readyModel(daemon, sandbox)
                model.stop()
                let ref = SessionRef(machineID: endpoint.id, sessionID: SeedSession.editsSessionID)
                await daemon.stopServer()
                #expect(await !model.send("one", to: ref))
                let notice = try #require(model.notices[.session(ref)])
                #expect(notice.state == .failed)
                #expect(notice.text.hasPrefix("Could not send the message on box: "))
                #expect(!notice.text.lowercased().contains("unknown error"))
                #expect(model.lastError == nil, "the failure is in the session, not over the app")
                #expect(model.notices[.list] == nil)
            }
        }
    }

    @Test func aCancelledRequestIsSilent() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint) = try await readyModel(daemon, sandbox)
                let ref = SessionRef(machineID: endpoint.id, sessionID: SeedSession.editsSessionID)
                for _ in 0..<5 {
                    let open = Task { await model.openSession(ref) }
                    open.cancel()
                    await open.value
                }
                #expect(model.lastError == nil)
                #expect(try model.state.machine(id: endpoint.id).isOnline)
                model.stop()
            }
        }
    }

    @Test func serverErrorsFromSeveralSessionActionsAreOneLineInThatSessionAndNoAlert() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint) = try await readyModel(daemon, sandbox)
                let unknown = SessionRef(machineID: endpoint.id, sessionID: "does-not-exist")
                await model.openSession(unknown)
                #expect(model.stepLogs[unknown]?.hasFailure == true, "the open says in the session why nothing shows")
                _ = await model.stop(unknown)
                #expect(model.notices[.session(unknown)]?.text.hasPrefix("Could not stop the chat on box: ") == true)
                _ = await model.kill(unknown)
                #expect(model.notices[.session(unknown)]?.text.hasPrefix("Could not end the chat on box: ") == true, "one line, the latest")
                #expect(model.lastError == nil)
                model.leaveSession(unknown)
                #expect(model.notices[.session(unknown)] == nil && model.stepLogs[unknown] == nil)
                model.stop()
            }
        }
    }

    /// #235: the cached machine is restored as offline before any connection was tried. That stale state must not show
    /// the banner, nor write "no machine answers".
    @Test func aStartFromCachedOfflineStatesShowsNoBannerAndWritesNoEvent() async throws {
        try await StoreSandbox.with { sandbox in
            let dead = try addDead("Studio", to: sandbox)
            try sandbox.cache.save(MachineSnapshot(machineID: dead.id, machine: nil, sessions: [], lastSeen: Date(timeIntervalSince1970: 1_000_000)))
            let configuration = AppModelConfiguration(
                machinesFile: sandbox.machinesFile, tokens: sandbox.keychainTokens, cache: sandbox.cache,
                deviceName: "t", tailscaleIsOn: { true }, telemetryFile: sandbox.telemetryFile
            )
            let model = AppModel(configuration: configuration)
            await model.start()
            #expect(model.connectivityBanner == nil, "a state from before the start is no answer")
            #expect(!model.configuration.telemetry.pending.contains { $0.message.hasPrefix("no machine answers") })
            model.stop()
        }
    }

    /// The banner after its quiet time (shortened to 0.3 s here), with one event; back in the foreground the banner from
    /// before goes at once and waits its quiet time again.
    @Test func bannerShowsWhenEveryMachineIsDeadAfterTheQuietTimeAndWaitsAgainAfterAResume() async throws {
        try await StoreSandbox.with { sandbox in
            let dead = try addDead("Dead A", to: sandbox)
            let timing = SpinnerTiming(delay: 0.3, minimum: 0.3)
            let model = AppModel(configuration: sandbox.configuration(tailscaleIsOn: { false }, connectivityBannerTiming: timing))
            @MainActor func events() -> Int { model.configuration.telemetry.pending.filter { $0.message.hasPrefix("no machine answers") }.count }
            func shows() async throws -> Bool { try await waitUntil { await MainActor.run { model.connectivityBanner == .notOnTailscale } } }
            let started = ProcessInfo.processInfo.systemUptime
            await model.start()
            try await settled(model, [dead.id])
            #expect(try await shows())
            #expect(ProcessInfo.processInfo.systemUptime - started >= timing.delay, "not before the quiet time")
            #expect(events() == 1, "the event is written when the banner shows")
            model.dismissConnectivityBanner()
            #expect(model.connectivityBanner == .notOnTailscale, "a tap does not hide a true warning")
            try await Task.sleep(for: .milliseconds(400))
            model.stop()
            await model.start()
            #expect(model.connectivityBanner == nil, "the state from before the background is no answer")
            #expect(model.configuration.telemetry.pending.contains { $0.message.hasPrefix("connecting again, banner hidden") })
            #expect(!model.configuration.telemetry.pending.contains { $0.message.hasPrefix("machines answer again") })
            #expect(try await shows())
            model.stop()
        }
    }
}

/// #235: when the connectivity banner shows, with the times passed in (no real waiting).
struct ConnectivityBannerClockTests {
    private let silent = ConnectivityBanner.tailscaleOnButSilent

    private func offline(_ name: String) -> MachineState {
        var machine = MachineState(endpoint: Fixtures.endpoint(name))
        machine.markOffline(now: Date(timeIntervalSince1970: 1_000_000))
        return machine
    }

    /// What the app does on every change: the connections as the clock counts them, decided, noted.
    private func note(_ clock: inout ConnectivityBannerClock, _ machines: [MachineState], at now: TimeInterval) {
        clock.note(ConnectivityBanner.decide(connections: clock.connections(of: machines), tailscaleIsOn: { true }), at: now)
    }

    /// Every tenth of a second from `start` to `end`.
    private func moments(_ start: TimeInterval, _ end: TimeInterval) -> [TimeInterval] {
        stride(from: start, through: end, by: 0.1).map { $0 }
    }

    /// A clock whose banner showed at 104: restarted at 100, the one machine failed at 101 and nothing answered since.
    private func shownAt104() -> (ConnectivityBannerClock, MachineState) {
        var clock = ConnectivityBannerClock()
        let studio = offline("Studio")
        clock.restart(machines: [studio.id], at: 100)
        let heardStudio = clock.heard(from: studio.id)
        #expect(heardStudio)
        note(&clock, [studio], at: 101)
        return (clock, studio)
    }

    @Test func theStandardRuleIsThreeSecondsQuietAndThreeSecondsShown() {
        #expect(ConnectivityBannerClock.standard == SpinnerTiming(delay: 3, minimum: 3))
    }

    @Test func aResumeWithStaleOfflineStatesAndTheHubAnsweringWithinASecondShowsNothing() throws {
        var clock = ConnectivityBannerClock()
        var hub = offline("Studio")
        let laptop = offline("Laptop")
        clock.restart(machines: [hub.id, laptop.id], at: 100)
        #expect(clock.connections(of: [hub, laptop]) == [.connecting, .connecting], "states from before count as connecting")
        note(&clock, [hub, laptop], at: 100)
        hub.apply(.hello(machine: try Fixtures.machine(), sessions: []))
        let heardHub = clock.heard(from: hub.id)
        #expect(heardHub)
        note(&clock, [hub, laptop], at: 100.4)
        let heardLaptop = clock.heard(from: laptop.id)
        #expect(heardLaptop)
        let heardAgain = clock.heard(from: laptop.id)
        #expect(!heardAgain, "heard once is enough")
        note(&clock, [hub, laptop], at: 100.5)
        #expect(moments(100, 110).allSatisfy { clock.banner(at: $0) == nil })
        #expect(clock.nextChange(at: 100.5) == nil)
    }

    @Test func aQuickPassThroughNothingAnsweringShowsNothing() {
        var clock = ConnectivityBannerClock()
        clock.note(silent, at: 100)
        #expect(clock.banner(at: 100) == nil)
        clock.note(nil, at: 100.5)
        #expect(moments(100, 110).allSatisfy { clock.banner(at: $0) == nil })
    }

    @Test func nothingAnsweringForThreeSecondsShowsTheBanner() {
        let (clock, _) = shownAt104()
        #expect(clock.nextChange(at: 101) == 104)
        #expect(moments(100, 103.9).allSatisfy { clock.banner(at: $0) == nil })
        #expect(clock.banner(at: 104) == silent)
        #expect(clock.banner(at: 200) == silent, "it stays while nothing answers")
    }

    @Test func theBannerStaysItsMinimumWhenTheMachinesAnswerHalfASecondLater() throws {
        var (clock, studio) = shownAt104()
        studio.apply(.hello(machine: try Fixtures.machine(), sessions: []))
        note(&clock, [studio], at: 104.5)
        #expect(moments(104.5, 106.9).allSatisfy { clock.banner(at: $0) == silent })
        #expect(clock.nextChange(at: 104.5) == 107)
        #expect(clock.banner(at: 107) == nil)
    }

    @Test func aTapEndsTheMinimumButNotATrueWarning() {
        var (clock, _) = shownAt104()
        clock.dismiss(at: 104.5)
        #expect(clock.banner(at: 104.5) == silent, "nothing answers: the warning is true and stays")
        clock.note(nil, at: 105)
        clock.dismiss(at: 105.5)
        #expect(clock.banner(at: 105.5) == nil)
        #expect(clock.nextChange(at: 105.5) == nil)
        clock.note(silent, at: 106)
        #expect(clock.banner(at: 108.5) == nil, "a new outage waits again")
        #expect(clock.banner(at: 109) == silent, "and the old tap does not hide it")
    }

    @Test func aRestartHidesABannerFromBeforeAndWaitsAgain() {
        var (clock, studio) = shownAt104()
        clock.restart(machines: [studio.id], at: 110)
        note(&clock, [studio], at: 110)
        #expect(clock.banner(at: 110) == nil)
        let heardStudio = clock.heard(from: studio.id)
        #expect(heardStudio)
        note(&clock, [studio], at: 110.5)
        #expect(clock.banner(at: 113) == nil)
        #expect(clock.banner(at: 113.5) == silent)
    }

    @Test func aShownBannerTakesTheNewReasonAtOnce() {
        var (clock, _) = shownAt104()
        clock.note(.notOnTailscale, at: 105)
        #expect(clock.banner(at: 105) == .notOnTailscale)
    }

    @Test func theImmediateRuleFollowsTheConnections() {
        var clock = ConnectivityBannerClock(timing: ConnectivityBannerClock.immediate)
        clock.note(silent, at: 100)
        #expect(clock.banner(at: 100) == silent)
        clock.note(nil, at: 100)
        #expect(clock.banner(at: 100) == nil)
    }
}
