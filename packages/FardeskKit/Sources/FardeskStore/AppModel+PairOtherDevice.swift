import FardeskClient
import FardeskModels
import Foundation

extension AppModel {
    /// The computer "Pair another device" opens a window on: the hub in hub mode (one code pairs the new device with all machines),
    /// else the machine itself. Nil in the demo, and nil while that computer is offline, too old to offer it, or only standing in for the hub.
    public func pairOtherDeviceMachine(_ machineID: UUID?) -> MachineEndpoint? {
        guard demo == nil, access.standIn == nil else { return nil }
        let state: MachineState?
        if isHubMode {
            // The hub's own machine, not whichever machine the sorted list shows first.
            state = self.state.machines.first { $0.hubInfo?.hub == true }
        } else {
            state = self.state.machines.first { $0.id == machineID }
        }
        guard let state, state.isOnline, state.machine?.supports(.pairOtherDevice) == true else { return nil }
        return isHubMode ? access.hubEndpoint : state.endpoint
    }

    /// A session that opens, shows and closes a pairing window on that computer; the caller starts it and stops it.
    public func pairOtherDeviceSession(_ machineID: UUID?) throws -> PairOtherDeviceSession? {
        guard let endpoint = pairOtherDeviceMachine(machineID) else { return nil }
        return PairOtherDeviceSession(api: try access.api(for: endpoint))
    }

    /// What the sheet names: the hub, or the machine.
    public func pairOtherDeviceTitle(_ machineID: UUID?) -> String {
        isHubMode ? hubDisplayName : state.machines.first { $0.id == machineID }.map { MachinePresentation(machine: $0, now: Date()).name } ?? "this computer"
    }
}
