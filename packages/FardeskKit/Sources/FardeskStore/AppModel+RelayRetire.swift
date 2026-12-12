import FardeskClient
import FardeskDemo
import FardeskModels
import Foundation

/// Ending relay registrations (R09): each step that is done is kept with the link in the vault, so a retry (Retry in Settings,
/// the next launch) repeats none of them, and the link and its send secret go only when every step is done.
extension AppModel {
    static let relayOffArea = "end the notifications through the relay"

    /// Retires every link `only` picks, one after another (one computer that cannot be reached holds back none of the others),
    /// and keeps the report for Settings.
    func retireAll(in vault: RelayKeyVault, only wanted: (RelayLink) -> Bool) async -> RelayReport {
        var result = RelayReport()
        do {
            for link in try vault.links() where wanted(link) {
                result.add(await retire(link, vault: vault), for: machineName(link.machineID))
            }
        } catch {
            report(error, area: Self.relayOffArea)
            result.failures.append("The relay keys on this phone could not be read: \(ErrorText.detail(error))")
            result.cleanupPending = true
        }
        relayWork.cleanup = result
        return result
    }

    /// Ends one registration everywhere it exists: the computer forgets it, the relay unregisters it, then the key leaves this
    /// phone. The link is marked retiring first, so even a killed app leaves something to retry.
    @discardableResult
    func retire(_ link: RelayLink, vault: RelayKeyVault) async -> RelayRetireOutcome {
        var progress = link.retirement ?? RelayRetirement()
        if !link.isRetiring { _ = persist(link.retiring(progress), in: vault) }
        var outcome = RelayRetireOutcome()
        if !progress.machineForgot {
            outcome.machine = await forgetOnMachine(link)
            progress.machineForgot = outcome.machine == .done
        }
        if !progress.relayUnregistered {
            outcome.relay = await unregisterAtRelay(link)
            progress.relayUnregistered = outcome.relay == .done
        }
        outcome.keychain = progress.isComplete ? remove(link, from: vault) : persist(link.retiring(progress), in: vault)
        return outcome
    }

    /// Ends a registration no computer has heard of (a turn-off came first, or the keychain could not keep it): the relay forgets
    /// it, or, when it cannot be reached, the link is kept as retiring so a later cleanup ends it (R10).
    func rollBack(_ link: RelayLink, vault: RelayKeyVault) async {
        guard case .failed = await unregisterAtRelay(link) else { return }
        _ = persist(link.retiring(RelayRetirement(machineForgot: true)), in: vault)
    }

    /// Tells the computer to forget the registration. A computer no longer paired with this phone has nothing to forget: once the
    /// relay has ended the registration, its next push is answered "gone" and it drops it.
    private func forgetOnMachine(_ link: RelayLink) async -> RelayStep {
        guard machines.endpoints.contains(where: { $0.id == link.machineID }) else { return .done }
        do {
            guard let api = try service(forMachine: link.machineID) as? FardeskAPI else { throw DemoError.notAvailable(Self.relayOffArea) }
            try await api.forgetPushRelay(relayId: link.relayId)
            noteMachineAnswered(link.machineID)
            return .done
        } catch {
            handleFailure(error, machineID: link.machineID, action: Self.relayOffArea, origin: .background)
            return .failed(ErrorText.detail(error))
        }
    }

    private func unregisterAtRelay(_ link: RelayLink) async -> RelayStep {
        do {
            guard let url = URL(string: link.relayUrl) else { return .failed("the relay address \(link.relayUrl) is not valid") }
            try await RelayAPI(baseURL: url).unregister(RelayRegistration(relayId: link.relayId, sendSecret: link.sendSecret))
            return .done
        } catch {
            if RelayCleanup.endedAtRelay(error) { return .done }
            report(error, area: Self.relayOffArea, machineID: link.machineID)
            return .failed(ErrorText.detail(error))
        }
    }

    private func persist(_ link: RelayLink, in vault: RelayKeyVault) -> RelayStep {
        do {
            try vault.save(link)
            return .done
        } catch {
            report(error, area: Self.relayOffArea, machineID: link.machineID)
            return .failed(ErrorText.detail(error))
        }
    }

    private func remove(_ link: RelayLink, from vault: RelayKeyVault) -> RelayStep {
        do {
            try vault.remove(relayId: link.relayId)
            return .done
        } catch {
            report(error, area: Self.relayOffArea, machineID: link.machineID)
            return .failed(ErrorText.detail(error))
        }
    }
}
