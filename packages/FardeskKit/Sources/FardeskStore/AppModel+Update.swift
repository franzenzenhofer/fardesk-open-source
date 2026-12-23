import CryptoKit
import FardeskClient
import FardeskModels
import Foundation

/// **Update all** (docs/VERSIONING.md, section 5): bring every machine up to the newest release one machine has.
/// With a hub the hub does the relay; without one the app fetches the package from the newest machine and posts it to
/// each older one itself. Either way the app then follows every machine until it runs the version it was asked to
/// install.
extension AppModel {
    /// Recomputes the update plan when what it is made of changed (called after every change of the state).
    func refreshUpdatePlan() {
        let inputs = state.machines.map(UpdatePlanInput.init(state:))
        guard inputs != updatePlanInputs else { return }
        updatePlanInputs = inputs
        updatePlan = UpdatePlan(machines: state.machines)
    }

    /// A machine of another major: the app shows one plain line for it and uses only its lifeline.
    public func runsDifferentVersion(_ machineID: UUID) -> Bool {
        (try? state.machine(id: machineID))?.machine.map { !$0.isCompatible } ?? false
    }

    /// What the machine said about itself; nil for an unknown machine and before its info arrived.
    func machineInfo(on machineID: UUID) -> Machine? {
        (try? state.machine(id: machineID))?.machine
    }

    /// Lenient: whether the machine can do `feature`, where a machine whose info has not arrived yet is not judged (true).
    /// For a feature whose control stays harmless on an older daemon (it answers a plain error the screen shows).
    public func machineSupports(_ feature: MachineFeature, on machineID: UUID) -> Bool {
        machineInfo(on: machineID)?.supports(feature) ?? true
    }

    /// Strict: only a machine that said it can do `feature` (an unknown machine or one without info: false). For a
    /// control that sends a route or a body an older daemon would refuse: a missing button is better than a refusal.
    public func machineAnnounces(_ feature: MachineFeature, on machineID: UUID) -> Bool {
        machineInfo(on: machineID)?.supports(feature) == true
    }

    /// The line at the top of the list: an update exists, one runs, or the last one did not finish.
    public var showsUpdateLine: Bool {
        updatePlan.summary != nil || isUpdating || machineUpdates.values.contains { if case .failed = $0 { true } else { false } }
    }

    public var isUpdating: Bool { machineUpdates.values.contains(where: \.isRunning) }

    /// The hub hands the package on. Without a hub, and while another computer stands in for it, the app does it itself.
    var updatesOnHub: Bool { isHubMode && access.standIn == nil }

    /// Updates every machine that is older than the newest one; returns when each is updated, failed or given up.
    public func updateAll() async {
        guard isAvailable(.machineUpdate), !isUpdating else { return }
        let plan = updatePlan
        guard let source = plan.source, !plan.isEmpty else { return }
        machineUpdates = Dictionary(uniqueKeysWithValues: plan.targets.map { ($0.id, MachineUpdateProgress.updating) })
        updateIntents = Dictionary(uniqueKeysWithValues: plan.targets.map { ($0.id, source.versionText) })
        // Held in `updateRun` so a wipe can stop it: a result that comes later belongs to the old login.
        let run = Task {
            let started = updatesOnHub ? await startOnHub(plan.targets) : await startByRelay(plan.targets, from: source)
            await follow(started)
            guard !Task.isCancelled else { return }
            await refreshAll()
        }
        updateRun = run
        await run.value
        if updateRun == run { updateRun = nil }
    }

    /// Runs the update for only one machine (Fix it, #553): the same relay the app uses without a hub, scoped to that
    /// machine, so a healthy peer is never touched. True when it fetched a package and handed it to the machine.
    func updateOne(_ machineID: UUID) async -> Bool {
        guard isAvailable(.machineUpdate), !isUpdating else { return false }
        let plan = updatePlan
        guard let source = plan.source, let target = plan.targets.first(where: { $0.id == machineID }),
            machines.endpoints.contains(where: { $0.id == machineID }) else { return false }
        machineUpdates[machineID] = .updating
        updateIntents[machineID] = source.versionText
        let started = await startByRelay([target], from: source)
        await follow(started)
        guard !Task.isCancelled else { return false }
        await refresh(machine: machineID)
        return !started.isEmpty
    }

    /// Every progress of a run goes through here: nothing is written once the run was stopped (a wipe).
    private func note(_ progress: MachineUpdateProgress?, for id: UUID) {
        guard !Task.isCancelled else { return }
        machineUpdates[id] = progress
    }

    /// The machines the hub started, each with the version the hub decided on: it can be older than the app's newest
    /// (the hub skips a holder whose package does not verify).
    private func startOnHub(_ targets: [VersionedMachine]) async -> [StartedUpdate] {
        do {
            guard let hub = access.hubEndpoint else { throw MachineAccessError.notLoggedIn(machine: "hub") }
            let result = try await access.api(for: hub, timeout: FardeskAPI.updateTimeout).hubUpdateAll()
            return targets.compactMap { target in
                guard let entry = result.machines.first(where: { HubIdentity.machineID(name: $0.name) == target.id }) else {
                    note(nil, for: target.id)
                    return nil
                }
                guard noteHub(entry, for: target) else { return nil }
                updateIntents[target.id] = result.version
                return StartedUpdate(machine: target, expected: result.version)
            }
        } catch {
            fail(targets, "could not update through the hub: \(ErrorText.detail(error))")
            return []
        }
    }

    /// True when the hub started the machine's update; the other answers settle it here.
    private func noteHub(_ entry: HubUpdateMachine, for target: VersionedMachine) -> Bool {
        switch entry.result {
        case .started: return true
        case .current: note(nil, for: target.id)
        case .failed, .unknown: note(.failed(message: entry.message ?? "The machine did not take the update"), for: target.id)
        }
        return false
    }

    /// Without a hub: the package and its signature (feature `signed-update`; none from a machine older than it) come
    /// from the newest machine and go to each older one. A machine that trusts a publisher key checks the signature and
    /// refuses with its own plain reason, which shows as that machine's failure; an older one ignores the header.
    private func startByRelay(_ targets: [VersionedMachine], from source: VersionedMachine) async -> [StartedUpdate] {
        let package: Data
        let signature: Data?
        do {
            guard let endpoint = machines.endpoints.first(where: { $0.id == source.id }) else { return [] }
            let api = try access.api(for: endpoint, timeout: FardeskAPI.updateTimeout)
            package = try await api.updatePackage()
            signature = try await api.updateSignature()
        } catch {
            fail(targets, "could not fetch the update from \(source.name): \(ErrorText.detail(error))")
            return []
        }
        let sha256 = SHA256.hash(data: package).map { String(format: "%02x", $0) }.joined()
        let access = access
        let endpoints = machines.endpoints
        var started: [StartedUpdate] = []
        await withTaskGroup(of: (VersionedMachine, String?).self) { group in
            for target in targets {
                guard let endpoint = endpoints.first(where: { $0.id == target.id }) else { continue }
                group.addTask { (target, await Self.install(package, sha256: sha256, signature: signature, on: endpoint, access: access)) }
            }
            for await (target, problem) in group {
                if let problem { note(.failed(message: problem), for: target.id) } else { started.append(StartedUpdate(machine: target, expected: source.versionText)) }
            }
        }
        return started
    }

    private nonisolated static func install(
        _ package: Data, sha256: String, signature: Data?, on endpoint: MachineEndpoint, access: MachineAccess
    ) async -> String? {
        do {
            try await access.api(for: endpoint, timeout: FardeskAPI.updateTimeout).installUpdate(package: package, sha256: sha256, signature: signature)
            return nil
        } catch {
            return ErrorText.detail(error)
        }
    }

    private func fail(_ targets: [VersionedMachine], _ message: String) {
        for target in targets { note(.failed(message: message), for: target.id) }
    }

    private func follow(_ started: [StartedUpdate]) async {
        let (access, interval, giveUp) = (access, configuration.updatePollInterval, configuration.updateGiveUpAfter)
        let endpoints = machines.endpoints
        await withTaskGroup(of: (UUID, MachineUpdateProgress).self) { group in
            for update in started {
                guard let endpoint = endpoints.first(where: { $0.id == update.machine.id }) else { continue }
                group.addTask {
                    (update.machine.id, await Self.wait(for: endpoint, to: update.expected, access: access, every: interval, upTo: giveUp))
                }
            }
            for await (id, progress) in group { note(progress, for: id) }
        }
    }

    /// Reads the machine until it runs `expected` with no update running any more, runs something newer, or says its
    /// update failed; a machine that restarts does not answer for a while, which is expected and not an error. A machine
    /// older than the progress report says nothing about a running update.
    private nonisolated static func wait(
        for endpoint: MachineEndpoint, to expected: String, access: MachineAccess, every interval: TimeInterval, upTo giveUp: TimeInterval
    ) async -> MachineUpdateProgress {
        let deadline = Date().addingTimeInterval(giveUp)
        while Date() < deadline {
            do { try await Task.sleep(for: .seconds(interval)) } catch { return .failed(message: "Cancelled") }
            guard let machine = try? await access.api(for: endpoint).machine() else { continue }
            if machine.update?.state == .failed {
                return .failed(message: machine.update?.message ?? "The machine could not install the update")
            }
            guard machine.update?.state != .running else { continue }
            if machine.version == expected { return .updated(version: machine.version) }
            if let newer = newerThanAsked(machine.version, expected) { return newer }
        }
        return .failed(message: "Not updated after \(Int(giveUp / 60)) minutes. Check the machine.")
    }

    /// Something else installed a newer release meanwhile: said as such, and nothing is put back.
    private nonisolated static func newerThanAsked(_ running: String, _ expected: String) -> MachineUpdateProgress? {
        guard let now = SemanticVersion(running), let asked = SemanticVersion(expected), now > asked else { return nil }
        return .failed(message: "It runs \(running), newer than the \(expected) that was asked for. Nothing else was installed.")
    }
}

/// A machine whose update was started, with the version that must arrive there.
private struct StartedUpdate {
    let machine: VersionedMachine
    let expected: String
}
