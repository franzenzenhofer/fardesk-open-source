import FardeskClient
import FardeskModels
import Foundation

/// The hub is away: a stand-in takes over and every call goes there until the hub is back (docs/DAEMON.md, Stand-ins).
/// Whether the hub is away is not this device's word: it may only be this device that does not reach it. So it asks the
/// stand-in, which looks for the hub itself and refuses while that answers.
extension AppModel {
    /// The hub's list could not be read. True when every call goes to another computer from now on, so it is read again there.
    func movedOn(after error: any Error) async -> Bool {
        guard phase == .ready, let run = hubFailureRun else { return false }
        let isAway = run.graceIsOver(grace: configuration.standInAfter, now: Date())
        guard access.standIn == nil else {
            guard isAway || error.endsStandIn else { return false }
            if error.isRefusedByStandIn { standInsWithKey = [] }
            if isAway { setHubStatus(.connecting, since: run.startedAt) }
            goThrough(nil)
            return true
        }
        guard isAway, error.isTransport, !asksStandIns else { return false }
        asksStandIns = true
        defer { asksStandIns = false }
        let login = loginLifetime
        guard let standIn = await standInThatTakesOver(), loginLifetime == login, access.standIn == nil, !Task.isCancelled else { return false }
        goThrough(standIn)
        // What it says about itself first: it runs the Coordinator now, and the row must not call it turned off.
        await refresh(machine: HubIdentity.machineID(name: standIn.name))
        return true
    }

    /// Everything that is open is opened again there. The computers keep their ids, so chats, drafts and rows stay.
    private func goThrough(_ standIn: HubStandIn?) {
        recordEvent("hub", standIn.map { "\($0.name) stands in for the hub" } ?? "asking the hub itself again")
        machines.endpoints.forEach { closeStream(of: $0.id) }
        access = access.through(standIn)
        hubPolls.dropInFlight()
        hubFailureRun = nil
    }

    /// The best stand-in that takes over. One that sleeps would cost its whole time-out, so all are looked for at once first.
    private func standInThatTakesOver() async -> HubStandIn? {
        let ways = (machines.standIns ?? []).compactMap { standIn in (try? api(of: standIn)).map { (standIn, $0) } }
        let problems = await withTaskGroup(of: (String, (any Error)?).self) { group in
            for (standIn, api) in ways {
                group.addTask {
                    do { _ = try await api.machine() } catch { return (standIn.name, error) }
                    return (standIn.name, nil)
                }
            }
            var problems: [String: any Error] = [:]
            for await (name, problem) in group { problems[name] = problem }
            return problems
        }
        // A key that does not count any more is replaced as soon as the hub is back.
        standInsWithKey.subtract(problems.filter { $0.value.isRefusedByStandIn }.keys)
        for (standIn, _) in ways where problems[standIn.name] == nil {
            do {
                try await api(of: standIn, timeout: configuration.requestTimeout).takeOver()
                return standIn
            } catch {
                recordEvent("hub", "\(standIn.name) does not stand in: \(ErrorText.detail(error))")
            }
        }
        return nil
    }

    private func api(of standIn: HubStandIn, timeout: TimeInterval? = nil) throws -> FardeskAPI {
        guard let hub = access.hubEndpoint else { throw MachineAccessError.notLoggedIn(machine: standIn.name) }
        return try access.through(standIn).api(for: hub, timeout: timeout ?? configuration.offlineProbeTimeout)
    }

    // MARK: Keys

    /// The hub names its stand-ins with every answer. One it names no more loses its key here.
    func noteStandIns(_ named: [HubStandIn]?) {
        guard named != machines.standIns else { return }
        for gone in machines.standIns ?? [] where named?.contains(gone) != true {
            standInsWithKey.remove(gone.name)
            do {
                try configuration.tokens.delete(HubIdentity.tokenID(hub: gone.url))
            } catch {
                report(error, area: "forget the key of a stand-in")
            }
        }
        machines.setStandIns(named)
        access.tokenCache.invalidate()
        cacheWriter.saveMachines(machines)
    }

    /// Gets this device's keys while the hub is there: one per stand-in and start of the app, as soon as it is online.
    func fetchStandInKeys(_ hub: FardeskAPI) async {
        let online = (machines.standIns ?? []).filter { machineIsListedOnline($0.name) && !standInsWithKey.contains($0.name) }
        guard !online.isEmpty, let login = hubLogin, login != standInKeysAskedWith else { return }
        standInKeysAskedWith = login
        defer { if standInKeysAskedWith == login { standInKeysAskedWith = nil } }
        do {
            let answer = try await hub.standInKeys()
            // Paired again meanwhile: these keys ended with the old login.
            guard login == hubLogin else { return }
            for key in answer.standIns { try configuration.tokens.save(key.token, HubIdentity.tokenID(hub: key.url)) }
            access.tokenCache.invalidate()
            // One that said no to this device is asked no more; one that did not answer the hub is asked again with the next poll.
            standInsWithKey.formUnion(answer.standIns.map(\.name) + answer.refused)
        } catch {
            guard login == hubLogin else { return }
            report(error, area: "get the keys of the stand-ins")
            if (error as? FardeskAPIError)?.isPassing == false { standInsWithKey.formUnion(online.map(\.name)) }
        }
    }

    private var hubLogin: String? { machines.hub.flatMap { try? configuration.tokens.load(HubIdentity.tokenID(hub: $0.url)) } }

    private func machineIsListedOnline(_ name: String) -> Bool {
        (try? state.machine(id: HubIdentity.machineID(name: name)))?.hubInfo?.online == true
    }

    // MARK: The Coordinator's chat

    /// The Coordinator's chat is one chat, whichever computer runs it: what waits for it under another computer comes
    /// along, and its screen keeps its rows. What the other computer had already taken is in the copy of the chat, so
    /// that is read first and nothing is asked twice.
    func gatherCoordinatorChat() async {
        guard let ref = coordinatorRef, ref.sessionID == SessionSummary.coordinatorID else { return }
        feeds.goOn(with: ref)
        let elsewhere = Set(outbox.messages.map(\.ref).filter { $0.machineID != ref.machineID && ($0.sessionID == ref.sessionID || $0.isPendingCoordinator) })
        guard !elsewhere.isEmpty else { return }
        guard let page = try? await service(forMachine: ref.machineID).activity(sessionID: ref.sessionID, before: nil, limit: firstPageRows) else { return }
        for old in elsewhere {
            outbox.reconcile(old, rows: page.items)
            for message in outbox.pending(for: old) { outbox.move(message.id, to: ref) }
        }
        // Not waited for: a message with a large file would hold up the next look at the hub.
        Task { await flushOutbox(on: ref.machineID) }
    }

    // MARK: Computers it does not reach

    /// A computer the stand-in has no key for: nobody reaches it until the hub is back, and it must not look online.
    func markUnreached(by hubState: HubState) {
        guard let standIn = access.standIn else { return }
        let reached = Set(hubState.machines.map { HubIdentity.machineID(name: $0.name) })
        for endpoint in machines.endpoints where !reached.contains(endpoint.id) {
            closeStream(of: endpoint.id)
            guard (try? state.machine(id: endpoint.id))?.hubInfo?.online != false else { continue }
            markMachineOffline(endpoint.id, problem: "\(standIn.name) stands in for the hub and does not reach \(endpoint.name).")
        }
    }
}

private extension Error {
    var isRefusedByStandIn: Bool {
        guard case .transport(let error)? = self as? FardeskAPIError else { return false }
        return error.isRefusedByStandIn
    }

    /// The stand-in is no hub any more (the hub is back), or it does not take this device's key: the hub is asked at once.
    var endsStandIn: Bool { isNotFound || isRefusedByStandIn }
}
