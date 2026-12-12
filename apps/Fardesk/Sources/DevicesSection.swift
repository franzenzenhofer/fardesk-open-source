import FardeskModels
import FardeskStore
import SwiftUI

/// Devices registered on each machine; swipe to revoke one, or revoke all of a machine.
struct DevicesSection: View {
    @Environment(AppModel.self) private var model
    /// What the readings wrote; only the newest reading may write into it, so an old answer never undoes a revocation.
    @State private var listing = DeviceListing()
    @State private var reading: Task<Void, Never>?
    @State private var revokeAll: MachineDevices?
    /// Devices that left the list on tap, before the machine has answered; they return when it refuses.
    @State private var revoked = OptimisticRemoval<Revoked>()
    /// Machines with a revoke under way: one at a time per machine.
    @State private var pending: Set<UUID> = []
    /// Revocations the machine took: their mark goes once a complete newest reading no longer has the device.
    @State private var settled: Set<Revoked> = []

    /// What a tap took off the list: one device of a machine, or all of them.
    private struct Revoked: Hashable, Sendable {
        let machineID: UUID
        /// nil: every device of the machine.
        let deviceID: String?
    }

    var body: some View {
        Group {
            if model.isDemo {
                Section("Devices") {
                    Text("Signed-in devices need a real machine.").foregroundStyle(.secondary)
                    Button("Revoke all", role: .destructive) {}.disabledInDemo(.devices)
                }
            }
            if listing.isLoading && listing.machines.isEmpty {
                Section("Devices") {
                    SpinnerLine("Reading devices...")
                }
            }
            ForEach(listing.machines, id: \.machineID) { machine in
                Section("Devices on \(machine.machineName)") {
                    if let problem = machine.problem {
                        Text(problem).font(.subheadline).foregroundStyle(.secondary)
                    }
                    if let failure = revoked.failure, failure.id.machineID == machine.machineID {
                        Text(failure.text).font(.subheadline).accessibilityIdentifier("revoke-failed")
                    }
                    ForEach(visibleDevices(of: machine)) { device in
                        row(device).swipeActions { revokeButton(device, on: machine) }
                    }
                    if !visibleDevices(of: machine).isEmpty {
                        Button("Revoke all", role: .destructive) { revokeAll = machine }
                    }
                }
            }
        }
        .task { if !model.isDemo { startReading() } }
        .onDisappear { reading?.cancel() }
        .onChange(of: model.machines.endpoints.map(\.id)) { _, ids in listing.prune(to: Set(ids)) }
        .haptic(Haptics.actionChosen, trigger: revoked.taps)
        .confirmationDialog(
            "Revoke every device?",
            isPresented: $revokeAll.isPresent(),
            titleVisibility: .visible
        ) {
            Button("Revoke all", role: .destructive) { revoke(nil, on: revokeAll) }
            Button("Cancel", role: .cancel) {}
        }
    }

    private func row(_ device: AuthDevice) -> some View {
        LabeledContent {
            Text(device.lastSeenAt.map { RelativeTimeFormat.short(from: $0, to: Date()) } ?? "Never")
        } label: {
            Text(device.current ? "\(device.name) (this device)" : device.name)
        }
    }

    private func revokeButton(_ device: AuthDevice, on machine: MachineDevices) -> some View {
        Button("Revoke", role: .destructive) { revoke(device.id, on: machine) }
    }

    private func visibleDevices(of machine: MachineDevices) -> [AuthDevice] {
        if revoked.isRemoved(Revoked(machineID: machine.machineID, deviceID: nil)) { return [] }
        return machine.devices.filter { !revoked.isRemoved(Revoked(machineID: machine.machineID, deviceID: $0.id)) }
    }

    /// The row leaves at once; the machine is told after, and the row returns with a line when it refuses.
    private func revoke(_ device: String?, on machine: MachineDevices?) {
        Task { await BiometricGate.run(.removeDevice) { performRevoke(device, on: machine) } }
    }

    private func performRevoke(_ device: String?, on machine: MachineDevices?) {
        guard let machine, !pending.contains(machine.machineID) else { return }
        let machineID = machine.machineID
        let id = Revoked(machineID: machineID, deviceID: device)
        let what = device.map { deviceID in "sign out \"\(machine.devices.first { $0.id == deviceID }?.name ?? deviceID)\"" } ?? "sign out every device"
        let refusal = RowRefusal.sentence(machine: machine.machineName, didNot: what)
        let started = $revoked.remove(id, refusal: refusal, { await model.revoke(device: device, on: machineID) != nil }) { done in
            pending.remove(machineID)
            if done { settled.insert(id) }
            await startReading().value
        }
        if started { pending.insert(machineID) }
    }

    /// Each machine shows up the moment it answers; a slow one never holds the others back. A newer reading cancels
    /// the one before it, and the one before can no longer write.
    @discardableResult
    private func startReading() -> Task<Void, Never> {
        reading?.cancel()
        let generation = listing.begin()
        listing.prune(to: Set(model.machines.endpoints.map(\.id)))
        let task = Task {
            for await machine in model.deviceUpdates() { listing.apply(machine, generation: generation) }
            guard listing.finish(generation: generation), !Task.isCancelled else { return }
            // Read again, the list no longer has the revoked devices: their marks can go.
            for id in settled { revoked.forget(id) }
            settled = []
        }
        reading = task
        return task
    }
}
