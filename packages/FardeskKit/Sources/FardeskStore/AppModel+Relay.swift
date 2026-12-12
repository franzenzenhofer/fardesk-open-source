import FardeskClient
import FardeskModels
import Foundation

private enum RelaySetupError: Error, LocalizedError {
    case machineDidNotAccept
    /// The owner turned the relay off while this registration was being made (R10).
    case turnedOff

    var errorDescription: String? {
        switch self {
        case .machineDidNotAccept: "the computer did not accept the registration"
        case .turnedOff: "turned off meanwhile"
        }
    }
}

extension AppModel {
    /// The computers that push to this phone through the relay (feature `pushRelay`, daemon in relay mode).
    public var relayMachines: [MachineState] {
        state.machines.filter { RelayPushPlan.usesRelay($0.machine) }
    }

    /// Relay work is queued or running (one owner runs it in order, R10): Settings is busy meanwhile.
    public var relayIsWorking: Bool { relayWork.isWorking }

    /// What the last turn-off or cleanup left (nil before the first): failures, and whether a Retry is needed (R09).
    public var relayCleanup: RelayReport? { relayWork.cleanup }

    /// Turns the relay on, or brings it up to date (another push address, other notification choices): every relay-mode
    /// computer gets a registration at the relay and the key for it. Safe to repeat; a computer that already has one only
    /// hears the new choices. Runs after the relay work asked for before it; a turn-off asked for later makes it stop.
    @discardableResult
    public func startRelayPush(_ setup: RelaySetup) async -> RelayReport {
        let generation = relayWork.generation
        return await relayWork.run { await self.registerAll(setup, generation: generation) }
    }

    /// Turns the relay off: every turn-on still under way goes stale at once, then every registration is ended on its computer
    /// and at the relay. One that cannot be ended yet stays as a retiring link with what was done (R09); the report says so.
    @discardableResult
    public func stopRelayPush(vault: RelayKeyVault) async -> RelayReport {
        relayWork.invalidate()
        return await relayWork.run { await self.retireAll(in: vault, only: { _ in true }) }
    }

    /// Finishes the registrations a turn-off could not end yet (at launch, and Retry in Settings). Never registers anything and
    /// never turns notifications on.
    @discardableResult
    public func resumeRelayCleanup(vault: RelayKeyVault) async -> RelayReport {
        await relayWork.run { await self.retireAll(in: vault, only: \.isRetiring) }
    }

    private func registerAll(_ setup: RelaySetup, generation: Int) async -> RelayReport {
        let relay: RelayAPI
        do {
            relay = try RelayAPI(baseURL: setup.relayURL)
        } catch {
            return RelayReport(failures: [ErrorText.detail(error)])
        }
        var report = RelayReport()
        for machine in relayMachines where relayWork.isCurrent(generation) {
            do {
                try await registerRelay(for: machine, setup: setup, relay: relay, generation: generation)
                report.registered.append(machine.shownName)
            } catch RelaySetupError.turnedOff {
                break
            } catch {
                report.failures.append("\(machine.shownName): \(ErrorText.detail(error))")
            }
        }
        return report
    }

    private func registerRelay(for machine: MachineState, setup: RelaySetup, relay: RelayAPI, generation: Int) async throws {
        let existing = try setup.vault.links().first { $0.machineID == machine.id && !$0.isRetiring }
        let reusable = RelayPushPlan.reusable(existing, for: setup)
        if let existing, reusable == nil { await retire(existing, vault: setup.vault) }
        let link: RelayLink
        if let reusable { link = reusable } else { link = try await makeLink(for: machine, setup: setup, relay: relay, generation: generation) }
        guard relayWork.isCurrent(generation) else { throw RelaySetupError.turnedOff }
        let request = RelayPushPlan.request(for: link, notifications: setup.notifications)
        let accepted: Void? = await performOnMachine(on: machine.id, action: "set up notifications through the relay") { try await $0.registerPushRelay(request) }
        guard accepted != nil else {
            if reusable == nil { await retire(link, vault: setup.vault) }
            throw RelaySetupError.machineDidNotAccept
        }
    }

    /// A new registration at the relay with a new key for this computer, kept in the shared keychain before the computer hears of
    /// it. One the relay gives after a turn-off, or one the keychain cannot keep, is ended at once (R10).
    private func makeLink(for machine: MachineState, setup: RelaySetup, relay: RelayAPI, generation: Int) async throws -> RelayLink {
        let registration = try await relay.register(apnsToken: setup.apnsToken, environment: setup.environment)
        let link = RelayLink(
            machineID: machine.id, relayUrl: setup.relayURL.absoluteString, relayId: registration.relayId, sendSecret: registration.sendSecret,
            key: RelayPush.newKey(), apnsToken: setup.apnsToken, environment: setup.environment
        )
        guard relayWork.isCurrent(generation) else {
            await rollBack(link, vault: setup.vault)
            throw RelaySetupError.turnedOff
        }
        do {
            try setup.vault.save(link)
        } catch {
            await rollBack(link, vault: setup.vault)
            throw error
        }
        return link
    }
}
