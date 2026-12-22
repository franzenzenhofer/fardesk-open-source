import FardeskModels
import Foundation

/// Leaving a login or a machine: everything the model holds in memory for it goes, in one step, so nothing of the old
/// login (a queued message, a chat title, a step log) can reach a machine that is paired later under the same name or
/// show in the widget. Disk, tokens and the machine list are the callers' business; this is the memory. Two exceptions:
/// the composer drafts and the kept outbox are the owner's own words, so they leave memory and disk here, on every path
/// that forgets.
extension AppModel {
    /// Wipe, logout, remote wipe, reset: every per-login dictionary of the model, then one announcement of the empty
    /// state (the badge list, the widget snapshot and the Live Activity follow it). `state` is already rebuilt.
    func forgetThisLogin() {
        loginLifetime.end()
        drafts.removeAll()
        outboxKeeper.removeAll()
        sendingWork.values.forEach { $0.cancel() }
        deliveryChains.values.forEach { $0.cancel() }
        resendTimers.values.forEach { $0.cancel() }
        chatCreations.values.forEach { $0.cancel() }
        noticeClears.values.forEach { $0.cancel() }
        updateRun?.cancel()
        feedFlush?.cancel()
        deliveryChains = [:]
        resendTimers = [:]
        resendAttempts = [:]
        outbox = Outbox()
        chatCreations = [:]
        newChats = [:]
        newChatOrigins = [:]
        unconfirmedStarts = []
        newChatFailureContexts = [:]
        failureReports = FailureReports()
        // A run of the old login stops by itself (`sendKeptReports`); it must not block the next one (#481).
        sendingKeptReports = false
        failureRetries = FailureRetries()
        lastErrorFailure = nil
        chatToOpen = nil
        noticeClears = [:]
        noticeClocks = [:]
        notices = [:]
        stepLogs = [:]
        startedSessions = [:]
        continuedChats = [:]
        answeredProcesses = [:]
        repairs.forgetAll()
        pendingImageRequests = PendingImageRequests()
        browsed = [:]
        recentFolderAnswers = [:]
        machineUpdates = [:]
        updateIntents = [:]
        repairingHooks = []
        updateRun = nil
        feeds.removeAll()
        feedFlush = nil
        dirtyFeeds = []
        feedGenerations = [:]
        machineGenerations = [:]
        streamTokens = [:]
        coordinatorSessionID = nil
        coordinatorSeenAt = nil
        coordinatorEndedSeenAt = nil
        hubStatus = nil
        knownHubName = nil
        hubFailureRun = nil
        forgetPushRegistration()
        forgetQueuedReports()
        stateChanged()
    }

    /// Forget-machine: the same for what belongs to one machine; the other machines keep everything.
    func forgetMachineInMemory(_ machineID: UUID) {
        machineLifetimes[machineID, default: Lifetime()].end()
        closeStream(of: machineID)
        drafts.removeAll(on: machineID)
        if hubMachineID == machineID { drafts.clear(.coordinator) }
        // The running work first: it is found by the outbox rows that go next, and dropping a handle stops nothing (#480).
        for message in outbox.messages where message.ref.machineID == machineID { sendingWork[message.id]?.cancel() }
        for (ref, chain) in deliveryChains where ref.machineID == machineID { chain.cancel() }
        outbox.removeAll(on: machineID)
        for ref in resendTimers.keys where ref.machineID == machineID { resendTimers[ref]?.cancel() }
        for ref in chatCreations.keys where ref.machineID == machineID { chatCreations[ref]?.cancel() }
        resendTimers = resendTimers.filter { $0.key.machineID != machineID }
        resendAttempts = resendAttempts.filter { $0.key.machineID != machineID }
        deliveryChains = deliveryChains.filter { $0.key.machineID != machineID }
        chatCreations = chatCreations.filter { $0.key.machineID != machineID }
        newChats = newChats.filter { $0.key.machineID != machineID }
        newChatOrigins = newChatOrigins.filter { $0.key.machineID != machineID }
        unconfirmedStarts = unconfirmedStarts.filter { $0.machineID != machineID }
        newChatFailureContexts = newChatFailureContexts.filter { $0.key.machineID != machineID }
        if failureReports.forget(machineID) { saveFailureReports() }
        browsed = browsed.filter { $0.key.machineID != machineID }
        stepLogs = stepLogs.filter { $0.key.machineID != machineID }
        startedSessions = startedSessions.filter { $0.key.machineID != machineID && $0.value.machineID != machineID }
        continuedChats = continuedChats.filter { $0.key.machineID != machineID }
        answeredProcesses = answeredProcesses.filter { $0.key.machineID != machineID }
        repairs.forget(machine: machineID)
        notices = notices.filter { !$0.key.belongs(to: machineID) }
        for scope in noticeClears.keys where scope.belongs(to: machineID) { noticeClears[scope]?.cancel() }
        noticeClears = noticeClears.filter { !$0.key.belongs(to: machineID) }
        noticeClocks = noticeClocks.filter { !$0.key.belongs(to: machineID) }
        pendingImageRequests.requests = pendingImageRequests.requests.filter { $0.key.machineID != machineID }
        recentFolderAnswers[machineID] = nil
        machineUpdates[machineID] = nil
        updateIntents[machineID] = nil
        repairingHooks.remove(machineID)
        feeds.removeAll(on: machineID)
        dirtyFeeds = dirtyFeeds.filter { $0.machineID != machineID }
        feedGenerations = feedGenerations.filter { $0.key.machineID != machineID }
        machineGenerations[machineID] = nil
        pushRegisteredMachines.remove(machineID)
        pushRegistering.remove(machineID)
        if hubMachineID == machineID { setCoordinatorSession(nil) }
    }
}

private extension NoticeScope {
    func belongs(to machineID: UUID) -> Bool {
        guard case .session(let ref) = self else { return false }
        return ref.machineID == machineID
    }
}
