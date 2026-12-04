import FardeskClient
import FardeskModels
import Foundation

/// What this device asks every machine to register for push: the request and the key that tells a new token or new
/// choices from the same ones.
struct PushRegistration {
    let key: String
    let request: DeviceRequest
}

/// Direct mode registers this device on each machine on its own, so each machine has its own state: a machine that was
/// asleep at launch, was paired later, or refused once is tried again when its stream connects (the hub branch of
/// `registerPush` keeps its single registration with the hub).
extension AppModel {
    /// Registers on the machines that do not have the current registration yet: all of them, or just `machineID`.
    /// Does nothing before the app has handed over its token, and nothing in hub mode.
    func registerPushWherePending(only machineID: UUID? = nil) async {
        guard access.hubEndpoint == nil, let registration = pushRequest else { return }
        let wanted = machines.endpoints.map(\.id).filter { id in
            (machineID == nil || id == machineID) && !pushRegisteredMachines.contains(id) && !pushRegistering.contains(id)
        }
        guard !wanted.isEmpty else { return }
        pushRegistering.formUnion(wanted)
        let taken = await withTaskGroup(of: (UUID, Bool).self) { group in
            for id in wanted {
                group.addTask { (id, await self.registerPush(registration.request, on: id)) }
            }
            var took: [UUID] = []
            for await (id, done) in group where done { took.append(id) }
            return took
        }
        pushRegistering.subtract(wanted)
        // A new token or new choices came in while this ran: what was just taken is the old registration.
        guard pushRequest?.key == registration.key else { return }
        pushRegisteredMachines.formUnion(taken)
    }

    private func registerPush(_ request: DeviceRequest, on machineID: UUID) async -> Bool {
        await performOnMachine(on: machineID, action: "register for notifications", origin: .background) {
            try await $0.registerDevice(request)
        } != nil
    }

    /// Logout, wipe, reset: the next login registers everything again.
    func forgetPushRegistration() {
        pushRegistrationKey = nil
        pushRequest = nil
        pushRegisteredMachines = []
        pushRegistering = []
    }
}
