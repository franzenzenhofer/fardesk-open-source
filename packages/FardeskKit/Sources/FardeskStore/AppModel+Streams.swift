import FardeskClient
import FardeskModels
import Foundation

extension AppModel {
    /// One reconnecting stream per machine that has a token; machines without one show as offline.
    func connectAll() {
        // Only the old connections are closed: coming back from the background, `stop()` already handed everything to
        // the writer. Whatever is pending (a machine just paired or removed) is queued for disk without waiting for it.
        closeConnections()
        cacheWriter.flushInBackground()
        // Launch, foreground and every reconnect: the states from before are no answer until each machine is heard (#235).
        restartConnectivityBanner()
        machines.endpoints.forEach { openStream(for: $0) }
        if isHubMode { startHubPolling() }
    }

    /// (Re)starts the live stream of one machine; a machine without a token shows as logged out.
    func openStream(for endpoint: MachineEndpoint) {
        closeStream(of: endpoint.id)
        let api: FardeskAPI
        do {
            api = try access.api(for: endpoint)
        } catch {
            return markOffline(endpoint.id, after: error)
        }
        let telemetry = configuration.telemetry
        let identity = configuration.telemetryIdentity
        let context = TelemetryContext(machine: machineName(endpoint.id))
        // A frame the app cannot read is dropped by the stream; the machines hear about it so the cause is found.
        let stream = ReconnectingStream(api: api, policy: configuration.backoff) { reason in
            telemetry.enqueue(identity.report("skipped a stream frame: \(reason)", area: "keep the live connection", context: context))
        }
        let token = UUID()
        streamTokens[endpoint.id] = token
        streams[endpoint.id] = Task { await consume(stream, of: endpoint, token: token) }
    }

    func closeStream(of machineID: UUID) {
        streams[machineID]?.cancel()
        streams[machineID] = nil
        streamTokens[machineID] = nil
    }

    private func consume(_ stream: ReconnectingStream, of endpoint: MachineEndpoint, token: UUID) async {
        do {
            for try await update in stream.updates() {
                // A closed or replaced stream still hands out what it had buffered: that is no longer the machine's word.
                guard streamTokens[endpoint.id] == token else { break }
                handle(update, from: endpoint.id)
            }
        } catch {
            // A stream that was closed or replaced fails with whatever its cancelled connection throws: that is not the
            // machine's state, and the stream that took its place may already have said better.
            guard streamTokens[endpoint.id] == token else { return }
            handleFailure(error, machineID: endpoint.id, action: "keep the live connection", origin: .background)
            if !error.isTokenRevoked, !error.isDeviceMoved { markOffline(endpoint.id, after: error) }
        }
        if streamTokens[endpoint.id] == token { streams[endpoint.id] = nil }
    }

    private func handle(_ update: StreamUpdate, from machineID: UUID) {
        switch update {
        case .connecting:
            // A retry of a machine already known to be Offline stays Offline, and a machine that is Online with a good
            // list stays Online (a failed stream still ends in markOffline); only a first attempt shows "Connecting".
            guard let connection = try? state.machine(id: machineID).connection else { break }
            switch connection {
            case .offline, .online, .connecting: break
            case .loggedOut: try? state.markConnecting(machineID: machineID)
            }
        case .connected:
            recordEvent("stream", "connected", machineID: machineID)
            catchUpOpenChats(on: machineID)
            Task {
                await flushOutbox(on: machineID)
                sendKeptReports()
                await registerPushWherePending(only: machineID)
                if machineID == hubMachineID { await refreshCoordinator() }
                await refreshPause(of: machineID)
                await flushTelemetry()
            }
        case .disconnected:
            recordEvent("stream", "disconnected", machineID: machineID)
            if !isHubMode { markOffline(machineID) }
        case .event(let event):
            noteStreamEvent(event, from: machineID)
            apply(event, from: machineID)
        }
    }
}
