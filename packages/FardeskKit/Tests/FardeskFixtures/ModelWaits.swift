import FardeskStore
import FardeskTestDaemon
import Foundation

extension AppModel {
    /// Whether the machine is in the list and online. False while it is not listed yet (a hub lists its machines a
    /// moment after the model starts).
    public func machineIsOnline(_ id: UUID) -> Bool {
        (try? state.machine(id: id))?.isOnline == true
    }

    /// Waits until the machine `id` is online. On a timeout the error says whether the machine was never listed or
    /// listed but never online, so a wrong id does not read as "never came online".
    public func waitUntilOnline(_ id: UUID, timeout: Duration = .seconds(10)) async throws {
        do {
            try await eventually("machine \(id) online", timeout: timeout, every: .milliseconds(50)) { machineIsOnline(id) }
        } catch is WaitTimedOut {
            let listed = state.machines.contains { $0.id == id }
            let what = listed ? "machine \(id) online (it is listed, never online)" : "machine \(id) in the list (never listed)"
            throw WaitTimedOut(what: what, timeout: timeout)
        }
    }
}
