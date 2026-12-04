import FardeskClient
import FardeskModels
import Foundation

/// The demo's display names: kept in memory like everything else, with the same rule as a real hub (no two machines
/// share a name, any case).
extension DemoWorld {
    func renameMachine(_ key: String, to name: String?) throws -> Machine {
        let next = name.flatMap(MachineDisplayName.clean)
        // The daemon counts UTF-16 units and refuses (400) instead of cutting.
        if let next, MachineDisplayName.exceedsLimit(next) {
            throw DemoWorld.invalid("A machine name has at most \(MachineDisplayName.maxLength) characters.")
        }
        if let next, isTaken(next, excluding: key) {
            throw DemoWorld.conflict("Another machine is already called \"\(next)\": every machine needs its own name.")
        }
        state.withLock { $0.displayNames[key] = next }
        let info = try machineInfo(key)
        emit([.hello(machine: info, sessions: sessions(of: key))], machineKey: key)
        return info
    }

    /// Whether another machine already has `name` as its name or display name (case-insensitive).
    private func isTaken(_ name: String, excluding key: String) -> Bool {
        let wanted = name.lowercased()
        return fixture.machines.contains { record in
            guard record.key != key else { return false }
            let display = state.withLock { $0.displayNames[record.key] }
            return [record.machine.name, display].compactMap { $0 }.contains { $0.lowercased() == wanted }
        }
    }

    static func invalid(_ message: String) -> FardeskAPIError {
        .server(status: 400, response: ErrorResponse(error: ErrorBody(code: .invalidRequest, message: message)))
    }
}
