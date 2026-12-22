import FardeskClient
import FardeskModels
import Foundation

/// What a machine says or fails to say: a stream event applied to the state, a machine marked offline, a failed call
/// turned into the right reaction.
extension AppModel {
    // MARK: Shared with the extensions

    /// Whether the machine is still in the app. An answer or a failure that arrives after the owner forgot the machine
    /// (or the hub stopped listing it) belongs to nothing on screen: it is dropped, without a notice (#340).
    func isListed(_ machineID: UUID) -> Bool {
        state.machines.contains { $0.id == machineID }
    }

    func apply(_ event: StreamEvent, from machineID: UUID) {
        guard isListed(machineID) else { return }
        Breadcrumbs.mark("apply event")
        defer { Breadcrumbs.mark("idle") }
        if case .activity(let sessionID, let activity) = event {
            return applyActivity(activity, sessionID: sessionID, from: machineID)
        }
        defer { heardFrom(machineID) }
        guard (try? state.machine(id: machineID))?.wouldChange(by: event) ?? true else { return }
        do {
            try state.apply(event, from: machineID)
            stateChanged()
            releaseAnswerHolds()
            followAnsweredChats(on: machineID)
            reportFinishedFixes(on: machineID)
            if case .hello = event {
                persist(machineID)
                sendKeptReports()
            }
        } catch {
            raiseFailure(error, machineID: machineID, action: "update the chats")
        }
    }

    func persist(_ machineID: UUID) {
        Breadcrumbs.mark("persist snapshot")
        defer { Breadcrumbs.mark("idle") }
        if let machine = try? state.machine(id: machineID) { cacheWriter.save(machine.snapshot) }
    }

    func markOffline(_ machineID: UUID, after error: (any Error)? = nil) {
        guard isListed(machineID) else { return }
        // A failed attempt is news even when the machine was offline already: it counts for the banner again.
        defer { heardFrom(machineID) }
        do {
            let before = try state.machine(id: machineID)
            var after = before
            if let error { after.markFailed(by: error, now: Date()) } else { after.markOffline(now: Date()) }
            guard after != before else { return }
            if let error {
                try state.markFailed(machineID: machineID, by: error, now: Date())
            } else {
                try state.markOffline(machineID: machineID, now: Date())
            }
            stateChanged()
            persist(machineID)
        } catch {
            raiseFailure(error, machineID: machineID, action: "update the machine state")
        }
    }

    /// A revoked token wipes everything. A cancelled call is silent. A machine that cannot be
    /// reached or refuses the token is marked Offline / Logged out, and alerts only when the user
    /// started the call on a machine that was reachable until now. Any other failure alerts only
    /// for a user-started call. Every alert names the machine and the action; `failure` gives it Try again and Report.
    func handleFailure(_ error: any Error, machineID: UUID, action: String, origin: CallOrigin, failure: FailureContext? = nil) {
        if wipeIfSignedOut(error) || error.isCancellation { return }
        if let problem = error.machineOfflineMessage { return markMachineOffline(machineID, problem: problem) }
        report(error, area: action, machineID: machineID)
        let wasReachable = (try? state.machine(id: machineID))?.isOnline == true
        let message = ErrorText.message(machine: machineName(machineID), action: action, error: error)
        if case .transport = error as? FardeskAPIError {
            markOffline(machineID, after: error)
            if origin == .user, wasReachable { raise(message, failure: failure) }
            return
        }
        if error.meansLoggedOut { return markOffline(machineID, after: error) }
        if origin == .user { raise(message, failure: failure) }
    }
}
