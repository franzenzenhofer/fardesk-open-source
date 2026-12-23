import FardeskModels
import Foundation

extension AppModel {
    /// The one place state changes are announced: the badge list changes only when it really changed, and the
    /// widget writer gets the new value (it debounces and writes off the main thread).
    func stateChanged() {
        Breadcrumbs.mark("state changed")
        defer { Breadcrumbs.mark("idle") }
        let items = state.needsYouSessions
        if items != needsYou { needsYou = items }
        let online = state.machines.filter(\.isOnline).map(OnlineMachine.init(state:))
        if online != onlineMachines { onlineMachines = online }
        updateConnectivityBanner()
        // Restored messages at one check wait for their computer to say what it is.
        outbox.chatsAwaitingLook.forEach(checkSentMessages)
        confirmStarts()
        onStateChange?(state)
    }

    /// The machine the Coordinator runs on: the hub itself (its coordinator has tools for every peer), else the computer
    /// without a hub that reports one (`CoordinatorPresentation.defaultMachine`).
    public var hubMachineID: UUID? {
        CoordinatorPresentation.defaultMachine(in: state.machines)?.id
    }

    /// The name of that computer, as its own rows show it.
    public var coordinatorMachineName: String {
        CoordinatorPresentation.defaultMachine(in: state.machines)?.shownName ?? hubDisplayName
    }

    /// False when the Coordinator's machine reports its Coordinator switched off; true while unknown (older daemons, no answer yet).
    public var coordinatorEnabled: Bool {
        CoordinatorPresentation.defaultMachine(in: state.machines)?.machine?.coordinatorEnabled ?? true
    }

    /// Whether the Coordinator can be used now (STATES.md K1-K3); nil while there is no machine.
    public var coordinatorAccess: CoordinatorAccess? {
        CoordinatorPresentation.access(machines: state.machines, tailscaleIsOn: configuration.tailscaleIsOn)
    }

    /// The key under which the Coordinator's first message and its steps are kept before its session exists.
    public var coordinatorPendingRef: SessionRef? {
        hubMachineID.map(SessionRef.pendingCoordinator(on:))
    }

    /// The Coordinator's chat: one fixed id where its computer has the chat, else the session an older one named, once it exists.
    public var coordinatorRef: SessionRef? {
        guard let hub = CoordinatorPresentation.defaultMachine(in: state.machines) else { return nil }
        let id = hub.machine?.supports(.coordinatorChat) == true ? SessionSummary.coordinatorID : coordinatorSessionID
        return id.map { SessionRef(machineID: hub.id, sessionID: $0) }
    }

    func setCoordinatorSession(_ id: String?) {
        guard id != coordinatorSessionID else { return }
        coordinatorSessionID = id
        coordinatorEndedSeenAt = nil
        do {
            try configuration.cache.saveCoordinatorID(id)
        } catch {
            // The screen still has the id in memory; only the next launch opens without it.
            report(error, area: "keep the Coordinator's chat")
        }
    }

    /// Reads the coordinator's session and its status from the hub machine in the background; opening the screen never
    /// waits for it. An ended Coordinator the list no longer shows and this app has no summary of is read once from the
    /// machine's whole list, so its screen shows the chat as stopped instead of nothing.
    public func refreshCoordinator() async {
        guard let machineID = hubMachineID else { return }
        let state = await perform(on: machineID, action: "read the coordinator", origin: .background) { try await $0.coordinatorState() }
        // A wipe or a new hub while the call waited: the answer belongs to a login or machine that is gone (SAM-13).
        guard let state, machineID == hubMachineID else { return }
        noteCoordinator(state)
        if state.status == .ended, let ref = coordinatorRef, sessionOrBrowsed(ref) == nil {
            _ = await allSessions(on: machineID)
        }
    }

    /// The coordinator session of a machine; nil when none runs yet (or the machine did not answer).
    public func coordinatorSession(on machineID: UUID) async -> SessionRef? {
        let state = await perform(on: machineID, action: "read the coordinator", origin: .background) { try await $0.coordinatorState() }
        return state?.sessionId.map { SessionRef(machineID: machineID, sessionID: $0) }
    }

    /// Sends a prompt to the coordinator of a machine; the result is the session to open.
    public func askCoordinator(_ prompt: String, on machineID: UUID) async -> SessionRef? {
        let result = await perform(on: machineID, action: "ask the coordinator") { try await $0.askCoordinator(prompt: prompt) }
        return result.map { SessionRef(machineID: machineID, sessionID: $0.sessionId) }
    }
}
