import FardeskClient
import FardeskModels
import Foundation

private enum RelaySetupError: Error, LocalizedError {
    case machineDidNotAccept

    var errorDescription: String? { "the computer did not accept the registration" }
}

extension AppModel {
    /// The computers that push to this phone through the relay (feature `pushRelay`, daemon in relay mode).
    public var relayMachines: [MachineState] {
        state.machines.filter { RelayPushPlan.usesRelay($0.machine) }
    }

    /// Turns the relay on, or brings it up to date (another push address, other notification choices): every relay-mode
    /// computer gets a registration at the relay and the key for it. Safe to repeat; a computer that already has one only
    /// hears the new choices.
    @discardableResult
    public func startRelayPush(_ setup: RelaySetup) async -> RelayReport {
        let relay: RelayAPI
        do {
            relay = try RelayAPI(baseURL: setup.relayURL)
        } catch {
            return RelayReport(failures: [ErrorText.detail(error)])
        }
        var report = RelayReport()
        for machine in relayMachines {
            do {
                try await registerRelay(for: machine, setup: setup, relay: relay)
                report.registered.append(machine.shownName)
            } catch {
                report.failures.append("\(machine.shownName): \(ErrorText.detail(error))")
            }
        }
        return report
    }

    /// Turns the relay off: every computer forgets its registration, the relay forgets this phone's address, the keys go.
    public func stopRelayPush(vault: RelayKeyVault) async {
        guard let links = try? vault.links() else { return }
        for link in links { await retire(link, vault: vault) }
    }

    private func registerRelay(for machine: MachineState, setup: RelaySetup, relay: RelayAPI) async throws {
        let existing = try setup.vault.links().first { $0.machineID == machine.id }
        let reusable = RelayPushPlan.reusable(existing, for: setup)
        if let existing, reusable == nil { await retire(existing, vault: setup.vault) }
        let link: RelayLink
        if let reusable { link = reusable } else { link = try await makeLink(for: machine, setup: setup, relay: relay) }
        let request = RelayPushPlan.request(for: link, notifications: setup.notifications)
        let accepted = await performOnMachine(on: machine.id, action: "set up notifications through the relay") { try await $0.registerPushRelay(request) }
        guard accepted != nil else {
            if reusable == nil { await retire(link, vault: setup.vault) }
            throw RelaySetupError.machineDidNotAccept
        }
    }

    /// A new registration at the relay with a new key for this computer, kept in the shared keychain before the computer hears of it.
    private func makeLink(for machine: MachineState, setup: RelaySetup, relay: RelayAPI) async throws -> RelayLink {
        let registration = try await relay.register(apnsToken: setup.apnsToken, environment: setup.environment)
        let link = RelayLink(
            machineID: machine.id, relayUrl: setup.relayURL.absoluteString, relayId: registration.relayId, sendSecret: registration.sendSecret,
            key: RelayPush.newKey(), apnsToken: setup.apnsToken, environment: setup.environment
        )
        do {
            try setup.vault.save(link)
        } catch {
            try? await relay.unregister(registration)
            throw error
        }
        return link
    }

    /// Ends one registration everywhere it exists. Each step is best effort: a computer that is off, or a relay that cannot be
    /// reached, must not keep the others from being cleaned up (a dead registration answers 403 and is dropped by the computer).
    private func retire(_ link: RelayLink, vault: RelayKeyVault) async {
        _ = await performOnMachine(on: link.machineID, action: "end the notifications through the relay", origin: .background) {
            try await $0.forgetPushRelay(relayId: link.relayId)
        }
        if let url = URL(string: link.relayUrl), let relay = try? RelayAPI(baseURL: url) {
            try? await relay.unregister(RelayRegistration(relayId: link.relayId, sendSecret: link.sendSecret))
        }
        try? vault.remove(relayId: link.relayId)
    }
}
