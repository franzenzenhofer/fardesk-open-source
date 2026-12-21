import FardeskModels
import FardeskStore
import SwiftUI

/// Devices registered on each machine: every row carries its own visible Revoke (a mouse, a keyboard or VoiceOver
/// reaches it without a swipe), the swipe says the same, and Revoke all is the section's button. One action per machine
/// at a time, from the tap on (#536, #543).
struct DevicesSection: View {
    @Environment(AppModel.self) private var model
    /// What the readings wrote; only the newest reading may write into it, so an old answer never undoes a revocation.
    @State private var listing = DeviceListing()
    @State private var reading: Task<Void, Never>?
    @State private var revokeAll: MachineDevices?
    /// Devices that left the list on tap, before the machine has answered; they return when it refuses.
    @State private var revoked = OptimisticRemoval<Revoked>()
    /// One action at a time per machine, marked from the tap on: its other rows and its Revoke all are off before the
    /// unlock can be asked again, and other machines stay usable.
    @State private var pending = PendingPerMachine()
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
                section(for: machine)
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

    /// One machine's section: its one pending line, its rows, and Revoke all. While an action of this machine waits,
    /// its other controls are off from that first tap, so only one operation and one unlock ever show there.
    private func section(for machine: MachineDevices) -> some View {
        let busy = pending.isBusy(machine.machineID)
        return Section("Devices on \(machine.machineName)") {
            if busy {
                SpinnerLine(RevokeWords.busy(on: machine.machineName))
                    .accessibilityIdentifier("revoke-busy-\(machine.machineID)")
            }
            if let problem = machine.problem {
                Text(problem).font(.subheadline).foregroundStyle(.secondary)
            }
            if let failure = revoked.failure, failure.id.machineID == machine.machineID {
                Text(failure.text).font(.subheadline).accessibilityIdentifier("revoke-failed")
            }
            ForEach(visibleDevices(of: machine)) { device in
                row(device, on: machine)
                    .disabled(busy)
                    .swipeActions { revokeButton(device, on: machine) }
            }
            if !visibleDevices(of: machine).isEmpty {
                Button("Revoke all", role: .destructive) { revokeAll = machine }
                    .disabled(busy)
            }
        }
    }

    /// One device with its own Revoke at the end of the row (#543): visible, reachable with a keyboard or VoiceOver,
    /// no swipe needed. The swipe takes this same action, gate and pending rule.
    private func row(_ device: AuthDevice, on machine: MachineDevices) -> some View {
        SettingsActionRow(
            title: device.current ? "\(device.name) (this device)" : device.name,
            detail: device.lastSeenAt.map { RelativeTimeFormat.short(from: $0, to: Date()) } ?? "Never",
            action: "Revoke"
        ) { revoke(device.id, on: machine) }
            .accessibilityIdentifier("revoke-device-\(device.id)")
    }

    private func revokeButton(_ device: AuthDevice, on machine: MachineDevices) -> some View {
        Button("Revoke", role: .destructive) { revoke(device.id, on: machine) }
            .disabled(pending.isBusy(machine.machineID))
            .accessibilityIdentifier("swipe-revoke-\(device.id)")
    }

    private func visibleDevices(of machine: MachineDevices) -> [AuthDevice] {
        if revoked.isRemoved(Revoked(machineID: machine.machineID, deviceID: nil)) { return [] }
        return machine.devices.filter { !revoked.isRemoved(Revoked(machineID: machine.machineID, deviceID: $0.id)) }
    }

    /// The machine is busy from this tap on, before the unlock is asked: a second row or Revoke all of it starts no
    /// second prompt. A refused or cancelled unlock gives its controls back.
    private func revoke(_ device: String?, on machine: MachineDevices?) {
        guard let machine, pending.begin(machine.machineID) else { return }
        Task {
            let confirmed = await BiometricGate.run(.removeDevice) { performRevoke(device, on: machine) }
            if !confirmed { pending.end(machine.machineID) }
        }
    }

    /// The row leaves at once; the machine is told after, and the row returns with a line when it refuses.
    private func performRevoke(_ device: String?, on machine: MachineDevices) {
        let machineID = machine.machineID
        let id = Revoked(machineID: machineID, deviceID: device)
        let what = device.map { deviceID in "sign out \"\(machine.devices.first { $0.id == deviceID }?.name ?? deviceID)\"" } ?? "sign out every device"
        let refusal = RowRefusal.sentence(machine: machine.machineName, didNot: what)
        let started = $revoked.remove(id, refusal: refusal, { await model.revoke(device: device, on: machineID) != nil }) { done in
            pending.end(machineID)
            if done { settled.insert(id) }
            await startReading().value
        }
        if !started { pending.end(machineID) }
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
