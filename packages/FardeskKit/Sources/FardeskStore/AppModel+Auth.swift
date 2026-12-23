import FardeskClient
import FardeskModels
import Foundation

extension AppModel {
    /// Tells every machine to forget this device, then wipes everything local.
    /// A machine that did not answer keeps this device registered and may still send it notifications: the owner is
    /// told which ones, after the wipe, so the alert stays on the login screen.
    public func logout(apnsToken: String?) async {
        suspendConnections()
        var unconfirmed: [String] = []
        do {
            unconfirmed = try await auth.logout(apnsToken: apnsToken, machines: machines).filter { $0.problem != nil }.map(\.machine)
        } catch {
            raise("Fardesk: could not log out of every machine: \(ErrorText.detail(error))", area: "log out", error: error)
        }
        wipeEverything(reason: nil)
        guard !unconfirmed.isEmpty else { return }
        let names = unconfirmed.formatted(.list(type: .and))
        raise("Logged out. \(names) did not answer and may still send notifications to this device.")
    }

    /// Self-wipe: tokens, offline cache and in-memory state go; the login screen comes back.
    func wipeEverything(reason: String?) {
        suspendConnections()
        access.tokenCache.invalidate()
        do {
            try cacheWriter.wipe {
                try localWipe.wipe()
                machines = MachineList()
                try configuration.machinesFile.save(machines)
            }
            rebuildAccess()
        } catch {
            raise("Fardesk: could not wipe everything on this device: \(ErrorText.detail(error))", area: "wipe the device", error: error)
        }
        state = AppState(endpoints: machines.endpoints, machineOrder: state.machineOrder)
        unpairedPeers = []
        phase = .loggedOut
        loginError = reason
        forgetThisLogin()
        onLoggedOut?()
    }

    /// Registers this device for push: once per launch for the same token and choices, with the hub alone in hub
    /// mode (it forwards to its machines), else on every machine at the same time.
    public func registerPush(
        apnsToken: String,
        environment: APNsEnvironment,
        notifications: [NotificationType] = [.done, .permission, .question, .ended]
    ) async {
        let request = DeviceRequest(
            apnsToken: apnsToken,
            environment: environment,
            name: configuration.deviceName,
            notifications: notifications
        )
        let key = "\(apnsToken)|\(environment)|\(notifications.map(\.rawValue).joined(separator: ","))"
        if pushRequest?.key != key { pushRegisteredMachines = [] }
        pushRequest = PushRegistration(key: key, request: request)
        if access.hubEndpoint != nil { return await registerPushOnHub() }
        await registerPushWherePending()
    }

    /// Hub mode: the one registration with the hub (it forwards to its machines), once per token and choices. One that
    /// did not reach the hub goes again with the next hub answer (`pollHub`); a refusal waits for a new token or choices.
    func registerPushOnHub() async {
        guard access.standIn == nil, let hub = access.hubEndpoint, let registration = pushRequest, pushRegistrationKey != registration.key else { return }
        pushRegistrationKey = registration.key
        do {
            try await access.api(for: hub).registerDevice(registration.request)
        } catch {
            pushRegistrationKey = nil
            guard !error.isTransport else { return }
            // Asking again would be refused again on every poll: the next token or change of choices asks.
            pushRequest = nil
            report(error, area: "register for notifications")
        }
    }

    /// Revokes one device (id or name) or, with nil, every device on a machine. Returns the count.
    public func revoke(device: String?, on machineID: UUID) async -> Int? {
        await performOnMachine(on: machineID, action: "sign the device out") { try await $0.revoke(device: device) }?.revoked
    }

    /// Forgets one machine on this device: its token, its cache and its place in the list.
    public func removeMachine(id: UUID) {
        suspendConnections()
        forgetMachineInMemory(id)
        machines.remove(id: id)
        // The list decides which machines exist: written first, so a token or cache that cannot be deleted does not
        // bring the machine back at the next start. The two deletes are tried and reported on their own.
        saveListWithoutForgottenMachine()
        do {
            try configuration.tokens.delete(id)
        } catch {
            raise("Fardesk: could not delete the login of this machine: \(ErrorText.detail(error))", area: "forget the machine", error: error)
        }
        access.tokenCache.invalidate()
        do {
            try cacheWriter.forget(machineID: id)
        } catch {
            raise("Fardesk: could not delete the saved chats of this machine: \(ErrorText.detail(error))", area: "forget the machine", error: error)
        }
        state.sync(endpoints: machines.endpoints)
        stateChanged()
        connectAll()
    }

    /// Written at once (#398): an app that ends before the writer's quiet time would find the forgotten machine in the
    /// list at the next start, with its login and chats gone. A list that cannot be written is said and queued again.
    private func saveListWithoutForgottenMachine() {
        do {
            try cacheWriter.saveMachinesNow(machines)
        } catch {
            raise("Fardesk: could not save the machine list: \(ErrorText.detail(error))", area: "forget the machine", error: error)
            cacheWriter.saveMachines(machines)
        }
    }
}
