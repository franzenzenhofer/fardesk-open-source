import FardeskClient
import FardeskModels
import Foundation

/// What one pairing attempt came to (`AppModel.pair(link:)`).
public enum PairingOutcome: Equatable, Sendable {
    case paired
    case failed(String)
    /// A different link arrived while another pairing ran: this one did not run and can be retried.
    case busy

    /// What a busy outcome says: wait for the other pairing and try this link again.
    public static let busyMessage = "Another pairing is already under way. Let it finish and try again."

    /// The words of an outcome that did not pair; nil when it paired.
    public var failure: String? {
        switch self {
        case .paired: nil
        case .failed(let text): text
        case .busy: Self.busyMessage
        }
    }
}

/// A pairing running right now and the link it runs for. A second `pair(link:)` for this same link waits for it and
/// reports its outcome (#337); one for any other link is told it is busy instead of sharing this outcome (#533).
struct InFlightPairing {
    let link: String
    let task: Task<PairingOutcome, Never>
}

/// What a push action came to: the session to show, when the action opens one, and whether an Allow was held for the
/// card in the app instead of being decided from the banner.
public struct PushOutcome: Equatable, Sendable {
    public let opens: SessionRef?
    public let heldForConfirmation: Bool

    public init(opens: SessionRef?, heldForConfirmation: Bool = false) {
        self.opens = opens
        self.heldForConfirmation = heldForConfirmation
    }
}

extension AppModel {
    /// Carries out a push action. Returns the session to show, when the action opens one.
    @discardableResult
    public func handle(_ action: PushAction) async -> SessionRef? {
        await carryOut(action).opens
    }

    /// Carries out a push action and says what it came to. The app asks only this, so the safety check of an Allow runs
    /// once, here (#332; before, the app checked and `handle` checked again).
    public func carryOut(_ action: PushAction) async -> PushOutcome {
        switch action {
        case .wipe:
            wipe()
            return PushOutcome(opens: nil)
        case .open(let target):
            return PushOutcome(opens: ref(for: target))
        case .decide(let decision, let target):
            guard let ref = ref(for: target), let requestID = target.requestID else { return PushOutcome(opens: nil) }
            // Allow on a destructive request is not decided from a banner: the card in the app asks first, as it does there.
            if await holdsForConfirmation(action) { return PushOutcome(opens: ref, heldForConfirmation: true) }
            await decide(decision, requestID: requestID, in: ref)
            return PushOutcome(opens: ref)
        case .answer(let option, let target):
            guard let ref = ref(for: target), let requestID = target.requestID else { return PushOutcome(opens: nil) }
            await answer(option, requestID: requestID, in: ref)
            return PushOutcome(opens: ref)
        case .reply(let text, let target):
            guard let ref = ref(for: target) else { return PushOutcome(opens: nil) }
            // Through the outbox like every typed message (#324): it shows in the chat, waits for an away computer and
            // goes again under its client message id; a failed direct send lost it.
            _ = await submit(OutgoingMessage(text: text), to: ref)
            // The action handler's return lets iOS suspend the app: the first try ends before it (delivered, or kept in
            // the outbox for later). The chain of the chat ends with this message's delivery.
            await deliveryChains[ref]?.value
            return PushOutcome(opens: ref)
        }
    }

    /// True when `carryOut` will not decide this action because it is an Allow the card in the app must ask about first.
    /// The app tells the owner so, as the banner action itself shows nothing.
    public func holdsForConfirmation(_ action: PushAction) async -> Bool {
        guard case .decide(.allow, let target) = action, let ref = ref(for: target), let requestID = target.requestID else { return false }
        return await needsConfirmation(requestID, in: ref)
    }

    /// Whether an Allow from a banner must wait for the card: the request is marked destructive, or the app cannot find
    /// it. A notification can arrive before the chat was ever opened: its newest page is read first. A request still not
    /// found after that (the read failed, it lies beyond the first page) is held: a flag that could not be read is never
    /// "safe" (#332).
    func needsConfirmation(_ requestID: String, in ref: SessionRef) async -> Bool {
        if pendingPermission(requestID, in: ref) == nil { await openSession(ref) }
        guard let permission = pendingPermission(requestID, in: ref) else { return true }
        return permission.destructive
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
    /// token; the machine and the token are stored. Returns what came of it.
    @discardableResult
    public func pair(link: String) async -> PairingOutcome {
        guard configuration.tailscaleIsOn() else {
            refusePairingWithoutTailscale()
            return .failed(TailscaleRequirement.offMessage)
        }
        // The one-time code of a link works once: a second call for the same pairing (a double tap, a scan and a paste)
        // would fail on it. Only that same link waits for the running pairing and reports its outcome; before, it came
        // back at once and the screen read "paired" from the missing error (#337). A different link meanwhile would
        // wrongly inherit that outcome: it is told it is busy and can be retried once that pairing ends (#533).
        if let running = pairing {
            return running.link == link ? await running.task.value : .busy
        }
        let run = Task { await self.pairOnce(link: link) }
        pairing = InFlightPairing(link: link, task: run)
        defer { pairing = nil }
        return await run.value
    }

    /// One pairing. Every failure path sets `loginError`, so one that ends without it paired; an error of an earlier
    /// attempt (or the launch text) is cleared first, it is not this attempt's result.
    private func pairOnce(link: String) async -> PairingOutcome {
        loginError = nil
        await exchange(link: link)
        return loginError.map(PairingOutcome.failed) ?? .paired
    }

    private func exchange(link: String) async {
        var step = PairingStep.readLink
        do {
            let payload = try PairingLink.parse(link)
            if payload.hub, access.hub == nil { return await pairNewHub(payload) }
            if let hub = access.hubEndpoint {
                return await pairHub(payload, hub: hub, newLogin: false)
            }
            step = .exchange
            let login = try await PairingExchange.login(for: payload, deviceName: configuration.deviceName, access: access)
            let token = login.token
            let existing = machines.endpoints.first { $0.url == payload.url }
            let endpoint = MachineEndpoint(payload: payload, id: existing?.id ?? UUID())
            step = .storeLogin
            try configuration.tokens.save(token, endpoint.id)
            access.tokenCache.invalidate()
            guard storePairedList(adding: endpoint, newLogin: existing == nil) else { return }
            state.sync(endpoints: machines.endpoints)
            notePeers(login.peers)
            loginError = nil
            await becomeReady()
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
        guard let hub = access.hubEndpoint else {
            // Never silent: without an error the pairing would count as paired.
            loginError = "Pairing failed: this link gives no hub address."
            return
        }
        hubStatus = .connecting
        await pairHub(payload, hub: hub, newLogin: true)
        if phase == .ready { return }
        machines = before
        // The pairing may have written part of the hub list (the file without its Keychain copy): the old list goes back.
        cacheWriter.saveMachines(machines)
        hubStatus = nil
        rebuildAccess()
        phase = phaseBefore
        if phaseBefore == .ready { connectAll() }
    }

    /// A link for the hub is the one token every machine is reached with. It is checked against the
    /// hub before the app says "paired"; a link for any other address is refused in words.
    private func pairHub(_ payload: PairingPayload, hub: MachineEndpoint, newLogin: Bool) async {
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
        // The hub just answered: whoever stood in for it is asked no more, and the keys for them ended with the old login.
        access = access.through(nil)
        standInsWithKey = []
        if let error = writePairedList(newLogin: newLogin ? hub.id : nil) {
            return failPairing("the hub accepted the link, but \(Self.listNotSaved(error))")
        }
        knownHubName = answer.hub
        await becomeReady()
        showNotice(ActionFeedback(text: "Paired with the hub (\(answer.hub))", state: .succeeded), in: .list)
    }

    private func failPairing(_ reason: String) {
        phase = .loggedOut
        loginError = "Pairing failed: \(reason)"
    }

    /// Adds the machine of a direct pairing and writes the list now. False when it could not be written: the list goes
    /// back to what it was and the pairing failed in words.
    private func storePairedList(adding endpoint: MachineEndpoint, newLogin: Bool) -> Bool {
        let before = machines
        machines.add(endpoint)
        guard let error = writePairedList(newLogin: newLogin ? endpoint.id : nil) else { return true }
        machines = before
        // The file may hold the new list while its Keychain copy failed: the old list goes back.
        cacheWriter.saveMachines(machines)
        loginError = "Pairing failed: \(Self.listNotSaved(error))"
        return false
    }

    /// Writes the list of a pairing before it says ready (#398): a start right after must find the machine, or it takes
    /// the new login for an orphaned one and wipes it. A list that cannot be written takes back the login saved for a
    /// new machine (a pairing again of a known one replaced its old login, so that one stays) and returns the error.
    private func writePairedList(newLogin: UUID?) -> (any Error)? {
        do {
            try cacheWriter.saveMachinesNow(machines)
            return nil
        } catch {
            recordPairingFailure(step: .storeLogin, error: error)
            if let newLogin { takeBackLogin(newLogin) }
            return error
        }
    }

    private func takeBackLogin(_ id: UUID) {
        do {
            try configuration.tokens.delete(id)
        } catch {
            raise("Fardesk: could not delete the login of the failed pairing: \(ErrorText.detail(error))", area: "pair", error: error)
        }
        access.tokenCache.invalidate()
    }

    private static func listNotSaved(_ error: any Error) -> String {
        "this device could not save the machine list: \(ErrorText.detail(error))"
    }

    private func ref(for target: PushTarget) -> SessionRef? {
        guard let endpoint = try? machines.find(named: target.machine) else { return nil }
        return SessionRef(machineID: endpoint.id, sessionID: target.sessionID)
    }
}
