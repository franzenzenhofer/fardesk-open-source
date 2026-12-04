import FardeskModels
import FardeskStore
import SwiftUI

/// Devices registered on each machine; swipe to revoke one, or revoke all of a machine.
struct DevicesSection: View {
    @Environment(AppModel.self) private var model
    @State private var machines: [MachineDevices] = []
    @State private var revokeAll: MachineDevices?
    @State private var isLoading = false
    /// Devices that left the list on tap, before the machine has answered; they return when it refuses.
    @State private var revokedIDs: Set<String> = []
    @State private var revokedAll: Set<UUID> = []
    @State private var pending: Set<UUID> = []
    @State private var failures: [UUID: String] = [:]
    @State private var revokedCount = 0

    var body: some View {
        Group {
            if model.isDemo {
                Section("Devices") {
                    Text("Signed-in devices need a real machine.").foregroundStyle(.secondary)
                    Button("Revoke all", role: .destructive) {}
                }
            }
            if isLoading && machines.isEmpty {
                Section("Devices") {
                    SpinnerLine("Reading devices...")
                }
            }
            ForEach(machines, id: \.machineID) { machine in
                Section("Devices on \(machine.machineName)") {
                    if let problem = machine.problem {
                        Text(problem).font(.subheadline).foregroundStyle(.secondary)
                    }
                    if let failure = failures[machine.machineID] {
                        Text(failure).font(.subheadline).accessibilityIdentifier("revoke-failed")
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
        .task { if !model.isDemo { await reload() } }
        .haptic(Haptics.actionChosen, trigger: revokedCount)
        .confirmationDialog(
            "Revoke every device?",
            isPresented: Binding(get: { revokeAll != nil }, set: { if !$0 { revokeAll = nil } }),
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
        if revokedAll.contains(machine.machineID) { return [] }
        return machine.devices.filter { !revokedIDs.contains($0.id) }
    }

    /// The row leaves at once; the machine is told after, and the row returns with a line when it refuses.
    private func revoke(_ device: String?, on machine: MachineDevices?) {
        Task { await BiometricGate.run(.removeDevice) { performRevoke(device, on: machine) } }
    }

    private func performRevoke(_ device: String?, on machine: MachineDevices?) {
        guard let machine, !pending.contains(machine.machineID) else { return }
        let machineID = machine.machineID
        pending.insert(machineID)
        failures[machineID] = nil
        revokedCount += 1
        withAnimation(Motion.state) {
            if let device { revokedIDs.insert(device) } else { revokedAll.insert(machineID) }
        }
        Task {
            let count = await model.revoke(device: device, on: machineID)
            if count == nil {
                withAnimation(Motion.state) {
                    if let device { revokedIDs.remove(device) } else { revokedAll.remove(machineID) }
                    failures[machineID] = "\(machine.machineName) did not sign the device out. It stays in the list."
                }
            }
            pending.remove(machineID)
            await reload()
            if count != nil {
                if let device { revokedIDs.remove(device) } else { revokedAll.remove(machineID) }
            }
        }
    }

    /// Each machine shows up the moment it answers; a slow one never holds the others back.
    private func reload() async {
        isLoading = true
        for await machine in model.deviceUpdates() {
            machines.removeAll { $0.machineID == machine.machineID }
            machines.append(machine)
            machines.sort { $0.machineName < $1.machineName }
        }
        isLoading = false
    }
}
