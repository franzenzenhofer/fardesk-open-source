import FardeskClient
import FardeskModels
import Foundation

extension AppModel {
    /// Carries out a push action. Returns the session to show, when the action opens one.
    @discardableResult
    public func handle(_ action: PushAction) async -> SessionRef? {
        switch action {
        case .wipe:
            wipe()
            return nil
        case .open(let target):
            return ref(for: target)
        case .decide(let decision, let target):
            guard let ref = ref(for: target), let requestID = target.requestID else { return nil }
            // Allow on a destructive request is not decided from a banner: the card in the app asks first, as it does there.
            if await holdsForConfirmation(action) { return ref }
            await decide(decision, requestID: requestID, in: ref)
            return ref
        case .answer(let option, let target):
            guard let ref = ref(for: target), let requestID = target.requestID else { return nil }
            await answer(option, requestID: requestID, in: ref)
            return ref
        case .reply(let text, let target):
            guard let ref = ref(for: target) else { return nil }
            await send(text, to: ref)
            return ref
        }
    }

    /// True when `handle` will not carry this action out because it is an Allow on a destructive permission: the card in
    /// the app asks first. The app tells the owner so, as the banner action itself shows nothing.
    public func holdsForConfirmation(_ action: PushAction) async -> Bool {
        guard case .decide(.allow, let target) = action, let ref = ref(for: target), let requestID = target.requestID else { return false }
        return await isDestructivePermission(requestID, in: ref)
    }

    /// Whether the open permission request is marked destructive. A notification can arrive before the chat was ever
    /// opened: its newest page is read first, so the flag is known and a missing flag never means "safe".
    func isDestructivePermission(_ requestID: String, in ref: SessionRef) async -> Bool {
        if pendingPermission(requestID, in: ref) == nil { await openSession(ref) }
        return pendingPermission(requestID, in: ref)?.destructive == true
    }

    private func pendingPermission(_ requestID: String, in ref: SessionRef) -> PermissionActivity? {
        for case .permission(let permission) in feeds.feed(for: ref).pendingRequests where permission.requestId == requestID {
            return permission
        }
        return nil
    }

    /// Self-wipe on a daemon's command. A wipe removes only what belongs to the machine that sent it; the push of an
    /// older daemon names no sender (`machine` is optional in the payload).
    /// - Hub mode: only the hub's own wipe counts; a push of a member, or one that names nobody, is ignored.
    /// - Direct mode: that machine's pairing goes and the others stay; the last one gone lands on the onboarding.
    /// - An unnamed sender: wiped only when this app has exactly one machine, else ignored.
    public func wipe(fromMachine sender: String? = nil) {
        if isHubMode {
            guard let sender, sender.caseInsensitiveCompare(hubDisplayName) == .orderedSame else {
                return Breadcrumbs.mark("ignore wipe: not from the hub")
            }
            return wipeEverything(reason: nil)
        }
        let named = sender.flatMap { name in machines.endpoints.first { $0.name.caseInsensitiveCompare(name) == .orderedSame } }
        guard let target = named ?? (sender == nil && machines.endpoints.count == 1 ? machines.endpoints.first : nil) else {
            return Breadcrumbs.mark("ignore wipe: sender unknown")
        }
        if machines.endpoints.count == 1 { return wipeEverything(reason: nil) }
        removeMachine(id: target.id)
    }

    /// Pairs by a `fardesk://pair?...` link: the one-time code in it is exchanged for this device's own
    /// token; the machine and the token are stored.
    public func pair(link: String) async {
        guard configuration.tailscaleIsOn() else { return refusePairingWithoutTailscale() }
        // The one-time code of a link works once: a second call for the same pairing (a double tap, a scan and a paste)
        // would fail on it and show an error for a pairing that is going through.
        guard !pairInFlight else { return }
        pairInFlight = true
        defer { pairInFlight = false }
        var step = PairingStep.readLink
        do {
            let payload = try PairingLink.parse(link)
            if payload.hub, access.hub == nil { return await pairNewHub(payload) }
            if let hub = access.hubEndpoint {
                return await pairHub(payload, hub: hub)
            }
            step = .exchange
            let login = try await PairingExchange.login(for: payload, deviceName: configuration.deviceName, access: access)
            let token = login.token
            let existing = machines.endpoints.first { $0.url == payload.url }
            let endpoint = MachineEndpoint(payload: payload, id: existing?.id ?? UUID())
            step = .storeLogin
            try configuration.tokens.save(token, endpoint.id)
            access.tokenCache.invalidate()
            machines.add(endpoint)
            cacheWriter.saveMachines(machines)
            state.sync(endpoints: machines.endpoints)
            notePeers(login.peers)
            loginError = nil
            phase = .ready
            connectAll()
            startTelemetryLoop()
        } catch {
            recordPairingFailure(step: step, error: error)
            loginError = "Pairing failed: \(ErrorText.detail(error))"
        }
    }

    /// Tailscale off: nothing is exchanged and the screen says why, in the words every pairing entry point uses.
    private func refusePairingWithoutTailscale() {
        recordPairingFailure(step: .tailscale)
        loginError = TailscaleRequirement.offMessage
    }

    /// The link of a hub machine switches this app to hub mode: the hub is saved, the one token is checked against
    /// it, and the machines come from the hub. A refused link leaves the app as it was.
    private func pairNewHub(_ payload: PairingPayload) async {
        let before = machines
        let phaseBefore = phase
        machines.setHub(HubLink(url: payload.url))
        rebuildAccess()
        guard let hub = access.hubEndpoint else { return }
        hubStatus = .connecting
        await pairHub(payload, hub: hub)
        if phase == .ready { return cacheWriter.saveMachines(machines) }
        machines = before
        hubStatus = nil
        rebuildAccess()
        phase = phaseBefore
        if phaseBefore == .ready { connectAll() }
    }

    /// A link for the hub is the one token every machine is reached with. It is checked against the
    /// hub before the app says "paired"; a link for any other address is refused in words.
    private func pairHub(_ payload: PairingPayload, hub: MachineEndpoint) async {
        guard hub.url.sameOrigin(as: payload.url) else {
            recordPairingFailure(step: .wrongHub)
            loginError = "This link is for \(payload.name) (\(payload.url.absoluteString)), not for the hub \(hubDisplayName) (\(hub.url.absoluteString)). Use the hub's link."
            return
        }
        phase = .loggingIn
        loginError = nil
        let answer: HubState
        let token: String
        do {
            token = try await PairingExchange.token(for: payload, deviceName: configuration.deviceName, access: access)
            answer = try await FardeskAPI(baseURL: hub.url, token: token, timeout: configuration.hubPollTimeout).hub()
        } catch {
            recordPairingFailure(step: .hubCheck, error: error)
            return failPairing("the hub at \(hub.url.absoluteString) did not accept the link: \(ErrorText.detail(error))")
        }
        do {
            try configuration.tokens.save(token, hub.id)
        } catch {
            recordPairingFailure(step: .storeLogin, error: error)
            // 2026-11-16: an unsigned build failed here with Keychain -34018 and the old text blamed the hub.
            return failPairing("the hub accepted the link, but this device could not store the login: \(ErrorText.detail(error))")
        }
        access.tokenCache.invalidate()
        knownHubName = answer.hub
        phase = .ready
        showNotice(ActionFeedback(text: "Paired with the hub (\(answer.hub))", state: .succeeded), in: .list)
        connectAll()
        startTelemetryLoop()
    }

    private func failPairing(_ reason: String) {
        phase = .loggedOut
        loginError = "Pairing failed: \(reason)"
    }

    private func ref(for target: PushTarget) -> SessionRef? {
        guard let endpoint = try? machines.find(named: target.machine) else { return nil }
        return SessionRef(machineID: endpoint.id, sessionID: target.sessionID)
    }
}
