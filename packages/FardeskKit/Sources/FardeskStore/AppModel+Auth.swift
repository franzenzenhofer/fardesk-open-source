import FardeskClient
import FardeskModels
import Foundation

extension AppModel {
    /// Tells every machine to forget this device, then wipes everything local.
    public func logout(apnsToken: String?) async {
        suspendConnections()
        do {
            _ = try await auth.logout(apnsToken: apnsToken, machines: machines)
        } catch {
            raise("Fardesk: could not log out of every machine: \(ErrorText.detail(error))", area: "log out", error: error)
        }
        wipeEverything(reason: nil)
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
        if let hub = access.hubEndpoint {
            guard pushRegistrationKey != key else { return }
            pushRegistrationKey = key
            do {
                try await access.api(for: hub).registerDevice(request)
            } catch {
                pushRegistrationKey = nil
                if !error.isTransport { report(error, area: "register for notifications") }
            }
            return
        }
        if pushRequest?.key != key { pushRegisteredMachines = [] }
        pushRequest = PushRegistration(key: key, request: request)
        await registerPushWherePending()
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
        do {
            try configuration.tokens.delete(id)
            access.tokenCache.invalidate()
            cacheWriter.saveMachines(machines)
            try cacheWriter.forget(machineID: id)
        } catch {
            raise("Fardesk: could not forget the machine: \(ErrorText.detail(error))", area: "forget the machine", error: error)
        }
        state.sync(endpoints: machines.endpoints)
        stateChanged()
        connectAll()
    }
}
