import FardeskClient
import FardeskModels
import Foundation

extension Error {
    var isTransport: Bool {
        if case .transport? = self as? FardeskAPIError { true } else { false }
    }

    /// The computer refused because of the state the chat is in (409).
    var isConflict: Bool {
        guard case .server(_, let response)? = self as? FardeskAPIError else { return false }
        return response.error.code == .conflict
    }

    var isNotFound: Bool {
        guard case .server(_, let response)? = self as? FardeskAPIError else { return false }
        return response.error.code == .notFound
    }

    /// The hub's sentence when a call was refused because the target machine is offline.
    public var machineOfflineMessage: String? {
        guard case .server(_, let response)? = self as? FardeskAPIError, response.error.code == .machineOffline else {
            return nil
        }
        return response.error.message
    }

    /// The hub's sentence plus when the computer last answered, in this device's time zone: "... It last answered at 14:42."
    /// Without that time (an older hub, or no answer since the hub started) the hub's sentence alone.
    public func machineOfflineNotice(timeZone: TimeZone = .current, now: Date = .now) -> String? {
        guard let message = machineOfflineMessage else { return nil }
        guard case .server(_, let response)? = self as? FardeskAPIError, let last = response.error.lastAnswered else { return message }
        return "\(message) It last answered at \(OfflineReason.clock(last, timeZone: timeZone, now: now))."
    }
}

/// The order of the hub polls: the periodic poll and a pull to refresh can overlap, and only an answer newer than every
/// one applied so far counts.
struct HubPollOrder {
    private var started = 0
    private var applied = 0
    private var dropped = 0

    /// A poll starts: its number.
    mutating func start() -> Int {
        started += 1
        return started
    }

    /// True when the answer of `poll` is newer than every answer applied so far; it is then the newest.
    mutating func admit(_ poll: Int) -> Bool {
        guard poll > applied else { return false }
        applied = poll
        return true
    }

    /// Every poll started so far counts as answered: their answers are dropped.
    mutating func dropInFlight() {
        applied = started
        dropped = started
    }

    /// The poll was on its way when its access was replaced.
    func isDropped(_ poll: Int) -> Bool { poll <= dropped }

    /// An answer newer than `poll` has been applied.
    func isOvertaken(_ poll: Int) -> Bool { poll < applied }
}

/// Hub mode: one login to the hub, the machine list and every machine's online state from
/// `GET /v1/hub`, one live stream per online machine through the hub.
extension AppModel {
    public var isHubMode: Bool { machines.hub != nil }

    /// Builds access and auth from the hub the machine list names (nil = every machine on its own).
    func rebuildAccess() {
        access = MachineAccess(
            tokens: configuration.tokens, timeout: configuration.requestTimeout, hub: machines.hub,
            cache: access.tokenCache, transport: configuration.hubTransport
        )
        auth = AuthSession(access: access)
        // A poll still on its way asked with the old login.
        hubPolls.dropInFlight()
    }

    /// Polls the hub now and then every `hubPollInterval` until `stop()`.
    func startHubPolling() {
        hubPoll?.cancel()
        hubFailureRun = nil
        let interval = configuration.hubPollInterval
        hubPoll = Task { [weak self] in
            while !Task.isCancelled {
                await self?.pollHub()
                try? await Task.sleep(for: .seconds(interval))
            }
        }
    }

    /// One poll of the hub: who is online, then what waits for an answering hub.
    public func pollHub() async {
        guard let api = await readHubList() else { return }
        await maintainHub(api)
    }

    /// Asks the hub who is online and applies the answer. An unreachable hub shows every machine
    /// offline and says so in words, but only after the hub failed for `hubFailureGrace`; the poll gives up after
    /// `hubPollTimeout`, not the 15 s default. The hub that answered; nil when no answer was applied.
    func readHubList() async -> FardeskAPI? {
        guard let hub = access.hubEndpoint else { return nil }
        let started = Date()
        let poll = hubPolls.start()
        do {
            let api = try access.api(for: hub, timeout: configuration.hubPollTimeout)
            let answer = try await api.hub()
            // The periodic poll and a pull to refresh overlap: an older answer that lands last would close the stream
            // the newer one opened and show the machine offline again (#340).
            guard hubPolls.admit(poll) else {
                recordEvent("hub", "dropped an older hub answer that came last")
                return nil
            }
            hubFailureRun = nil
            if let standIn = access.standIn {
                setHubStatus(.standIn(name: standIn.name), since: started)
            } else {
                knownHubName = answer.hub
                setHubStatus(.reachable, since: started)
                noteStandIns(answer.standIns)
            }
            applyHub(answer)
            await gatherCoordinatorChat()
            return api
        } catch {
            guard countsAsFailure(error, of: poll) else {
                recordEvent("hub", "dropped an older hub failure that came last")
                return nil
            }
            handleHubFailure(error, since: started)
            return await movedOn(after: error) ? await readHubList() : nil
        }
    }

    /// A failure that lands late says nothing about now: nothing of a replaced access counts, and no trouble of a poll
    /// a newer answer overtook. A refused login of the current access always does.
    private func countsAsFailure(_ error: any Error, of poll: Int) -> Bool {
        if hubPolls.isDropped(poll) { return false }
        return !hubPolls.isOvertaken(poll) || error.meansLoggedOut || error.isDeviceMoved
    }

    /// What goes to a hub that just answered (#464: a pull to refresh reads the computers meanwhile). None of it is a
    /// stand-in's business: it keeps no messages, and this device stays registered with the hub.
    func maintainHub(_ api: FardeskAPI) async {
        guard access.standIn == nil else { return }
        await fetchStandInKeys(api)
        // A push registration that did not reach the hub goes now that it answers (SAM-27).
        if pushRegistrationKey == nil, pushRequest != nil { await registerPushOnHub() }
        if outbox.hasKeptOnHub { await followKeptMessages(api) }
    }

    /// Reads what became of the messages the hub keeps for an away computer (#261), only while there are some. A hub that
    /// cannot say (an error) changes nothing: the next poll asks again.
    private func followKeptMessages(_ api: FardeskAPI) async {
        let asked = outbox.keptOnHubIDs
        guard let list = try? await api.hubMessages() else { return }
        outbox.applyHubOutcomes(list.messages, askedFor: asked)
    }

    /// The name shown for the hub: what the hub called itself, else its machine in the list, else its address.
    public var hubDisplayName: String {
        knownHubName ?? machines.endpoints.first?.name ?? hubAddress
    }

    public var hubAddress: String { machines.hub?.url.host() ?? "" }

    /// The line for the top of the Machines screen; nil when the hub answers.
    public var hubBannerText: String? {
        hubStatus?.bannerText(hubName: hubDisplayName, address: hubAddress)
    }

    /// Records every change of the hub's reachability as an event with the reason.
    func setHubStatus(_ status: HubStatus, since started: Date) {
        guard hubStatus != status else { return }
        hubStatus = status
        switch status {
        case .reachable: recordEvent("hub", "the hub answers", since: started)
        case .standIn(let name): recordEvent("hub", "\(name) answers for the hub", since: started)
        case .unreachable(let reason): recordEvent("hub", "the hub does not answer: \(reason)", since: started)
        case .connecting: break
        }
    }

    func applyHub(_ hubState: HubState) {
        guard let hub = machines.hub else { return }
        let endpoints = HubIdentity.endpoints(of: hubState, hub: hub)
        let added = endpoints.filter { endpoint in !machines.endpoints.contains(endpoint) }
        var changed = false
        // Which computers there are is the hub's word alone: a stand-in may not know all of them, and none is forgotten for that.
        if access.standIn == nil, !added.isEmpty || endpoints.count != machines.endpoints.count {
            adoptHubMachines(endpoints, added: added)
            changed = true
        }
        Breadcrumbs.mark("apply hub")
        defer { Breadcrumbs.mark("idle"); if changed { stateChanged() } }
        for info in hubState.machines {
            let machineID = HubIdentity.machineID(name: info.name)
            let before = (try? state.machine(id: machineID))?.hubInfo
            let wasOnline = before?.online ?? false
            if (try? state.machine(id: machineID))?.wouldChange(by: info) ?? true {
                try? state.apply(hub: info, on: machineID)
                changed = true
            }
            heardFrom(machineID)
            recordOnlineChange(of: machineID, from: before, to: info.online, problem: info.problem)
            guard let endpoint = endpoints.first(where: { $0.id == machineID }) else { continue }
            if info.online, !wasOnline {
                Task {
                    await flushOutbox(on: machineID)
                    sendKeptReports()
                }
            }
            if info.online, streams[machineID] == nil { openStream(for: endpoint) }
            if !info.online { closeStream(of: machineID) }
        }
        markUnreached(by: hubState)
    }

    /// A call answered `machine_offline`: the machine shows Offline with the hub's sentence, no alert.
    func markMachineOffline(_ machineID: UUID, problem: String) {
        guard isListed(machineID) else { return }
        do {
            let before = try state.machine(id: machineID).hubInfo
            try state.markOffline(machineID: machineID, problem: problem, now: Date())
            recordOnlineChange(of: machineID, from: before, to: false, problem: problem)
            persist(machineID)
            heardFrom(machineID)
        } catch {
            raiseFailure(error, machineID: machineID, action: "update the machine state")
        }
    }

    /// A computer that went online or offline is an event, whoever noticed it first: the hub's list or a refused call.
    private func recordOnlineChange(of machineID: UUID, from before: HubMachine?, to online: Bool, problem: String?) {
        guard let before, before.online != online else { return }
        let reason = problem.map { ": \($0)" } ?? ""
        recordEvent("hub", "\(before.name) went \(online ? "online" : "offline")\(reason)", machineID: machineID)
    }

    /// Takes the hub's list as the machine list. A machine the hub no longer lists is gone: its stream is closed (it
    /// would reconnect forever and raise list notices), and everything held for it leaves memory and disk.
    private func adoptHubMachines(_ endpoints: [MachineEndpoint], added: [MachineEndpoint]) {
        let listed = Set(endpoints.map(\.id))
        for gone in machines.endpoints where !listed.contains(gone.id) {
            forgetMachineInMemory(gone.id)
            do {
                try cacheWriter.forget(machineID: gone.id)
            } catch {
                raiseFailure(error, machineID: gone.id, action: "forget the machine")
            }
        }
        machines.replaceEndpoints(endpoints)
        state.sync(endpoints: endpoints)
        for endpoint in added {
            guard let snapshot = configuration.cache.load(machineID: endpoint.id) else { continue }
            try? state.restore(snapshot)
        }
        cacheWriter.saveMachines(machines)
    }

    /// The hub refused the token (not revoked, not reachable): streams stop and the pairing screen asks for a new pairing link.
    private func signOutLocally(_ reason: String) {
        suspendConnections()
        phase = .loggedOut
        loginError = reason
        recordEvent("hub", reason)
    }

    private func handleHubFailure(_ error: any Error, since started: Date) {
        if wipeIfSignedOut(error) { return }
        if error.meansLoggedOut { return signOutLocally("The hub did not accept this login. Log in again.") }
        if error.isCancellation { return }
        var run = hubFailureRun ?? HubFailureRun(startedAt: started)
        run.recordFailure()
        hubFailureRun = run
        guard run.graceIsOver(grace: configuration.hubFailureGrace, now: Date()) else {
            // Within the grace the last known state stays; the wait is written down once per run.
            if run.isFirst {
                recordEvent("hub", "the hub did not answer, waiting \(Int(configuration.hubFailureGrace)) s before saying so: \(ErrorText.detail(error))", since: started)
            }
            return
        }
        let first = !(hubStatus?.isUnreachable ?? false)
        setHubStatus(.unreachable(reason: ErrorText.detail(error)), since: run.startedAt)
        if first { report(error, area: "reach the hub") }
        for endpoint in machines.endpoints { markOffline(endpoint.id, after: error) }
    }
}
