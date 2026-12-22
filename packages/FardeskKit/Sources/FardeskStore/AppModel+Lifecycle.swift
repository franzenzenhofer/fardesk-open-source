import FardeskClient
import FardeskModels
import Foundation

/// Start, background and back again: the machine list and the cache are read, the connections opened and closed.
extension AppModel {
    /// Loads the machine list and tokens; when logged in, shows the cached sessions at once and
    /// connects a live stream per machine.
    public func start() async {
        await drafts.load()
        if demo != nil { return startDemo() }
        guard !startInFlight else { return }
        startInFlight = true
        defer { startInFlight = false }
        Breadcrumbs.mark("start")
        defer { Breadcrumbs.mark("idle") }
        if StartKind.decide(phase: phase, pausedInBackground: pausedInBackground) == .resume { return resume() }
        pausedInBackground = false
        do {
            machines = try loadMachines()
            if try settleReinstall() { return }
            if machines.hub != access.hub { rebuildAccess() }
            hubStatus = isHubMode ? .connecting : nil
            state.sync(endpoints: machines.endpoints)
            // Before the cache puts back the states of the last run: they are no answer (#235).
            restartConnectivityBanner()
            guard try auth.isLoggedIn() else { return phase = .loggedOut }
            coordinatorSessionID = configuration.cache.loadCoordinatorID()
            coordinatorSeenAt = configuration.cache.loadCoordinatorSeen()
            failureReports = configuration.cache.loadFailureReports()
            await restoreCache()
            recordEvent("app", "start (launch or foreground)")
            await becomeReady()
        } catch is MachineAddressError {
            // Machines saved by an older version (https, with a pin): start clean once and say why.
            wipeEverything(reason: Self.repairReason)
        } catch {
            phase = .loggedOut
            raise("Fardesk: could not read the saved machines: \(ErrorText.detail(error))", area: "start", error: error)
        }
    }

    /// Every way to a ready app (a start, a first pairing, a hub's link) goes through here. The outbox an earlier run kept
    /// is read first, once (#322: without it no later change of a message was written to disk), and before any stream
    /// connects: the messages an earlier run did not get to a computer go out with the first sign of it.
    func becomeReady() async {
        await outboxKeeper.load(waitingFor: { [self] in machineName($0) }, restore: { [self] kept in
            outbox.restore(kept)
            drafts.recoverHandoffs(restored: kept, pending: Set(outbox.messages.map(\.id)))
            restoreNewChats(kept)
            confirmStarts()
        })
        phase = .ready
        connectAll()
        startTelemetryLoop()
        outbox.chatsAwaitingLook.forEach(checkSentMessages)
        armSentWatch()
    }

    static let repairReason =
        "Fardesk 4 works only over Tailscale and has no certificate of its own. Pair again: run `fardeskd pair` on your computer (on the hub, if you have one) and scan the code."

    /// Back from the background: the sessions, feeds and machine list in memory stay as they are; what `stop()` closed
    /// (the streams, the hub poll) is opened again, and the telemetry loop, which `stop()` leaves running, starts anew.
    private func resume() {
        pausedInBackground = false
        reopenAfterBackground()
    }

    /// The app goes to the background: flushes everything to disk and stops every live stream. A later `start()`
    /// resumes from memory (see `StartKind`).
    public func stop() {
        drafts.flush()
        if demo != nil { return }
        pausedInBackground = true
        backgroundEntries += 1
        suspendConnections()
    }

    /// Stops every live stream and the hub poll.
    func closeConnections() {
        streams.values.forEach { $0.cancel() }
        streams = [:]
        hubPoll?.cancel()
        hubPoll = nil
        bannerTick?.cancel()
        bannerTick = nil
        // Backgrounded or leaving: no message is sent again behind the user's back; the queue waits for the next sign.
        resendTimers.values.forEach { $0.cancel() }
        resendTimers = [:]
    }

    /// Closes the connections and hands feeds, cache and telemetry to the writers. The main thread does not wait for
    /// the disk: the app asks the system for background time around `stop()` so the queued write can finish.
    func suspendConnections() {
        closeConnections()
        configuration.telemetry.flushInBackground()
        // Feeds first: flushFeeds only queues them on the cache writer, and the flush then writes the queue to disk.
        flushFeeds()
        cacheWriter.flushInBackground()
        Task { await flushTelemetry() }
    }

    /// Writes what `stop()` queued and returns when it is on disk. It blocks its thread: the app runs it detached,
    /// inside the background time it asked the system for.
    public func backgroundWrites() -> @Sendable () -> Void {
        let cache = cacheWriter
        let drafts = drafts.writer
        let outbox = outboxKeeper.writer
        let telemetry = configuration.telemetry
        return {
            cache.flush()
            drafts.flush()
            outbox.flush()
            telemetry.flushToDisk()
        }
    }

    /// The app became active or went away. The session list order is held during active use; coming back after a
    /// pause of `ReturnAfterPause.refreshAfterAbsence` applies the moves held meanwhile. `now` is injected.
    public func noteActivity(_ activity: AppActivity, at now: Date = Date()) {
        state.noteActivity(activity, at: now)
    }

    // MARK: Private

    private func loadMachines() throws -> MachineList {
        var stored = try configuration.machinesFile.load()
        // Hub mode comes from pairing and is kept on disk; the configuration hub is a debug/test override that wins.
        if let hub = configuration.hub { stored.setHub(hub) }
        return stored
    }

    /// Reads the cached machine snapshots on a background thread (the launch screen shows meanwhile) and puts them in place.
    private func restoreCache() async {
        let cache = configuration.cache
        let ids = machines.endpoints.map(\.id)
        let snapshots = await Task.detached { ids.compactMap { cache.load(machineID: $0) } }.value
        Breadcrumbs.mark("restore cache")
        defer { Breadcrumbs.mark("idle") }
        for snapshot in snapshots { try? state.restore(snapshot) }
        stateChanged()
    }
}
