import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation

extension StoreSandbox {
    /// A paired model on a real daemon that is online, plus a second saved machine whose address answers nobody
    /// (a real closed port): the fleet a laptop that sleeps makes. Returns the model, the real machine and the sleeper.
    @MainActor
    func readyModelWithSleepingMachine(_ daemon: TestDaemon) async throws -> (AppModel, MachineEndpoint, MachineEndpoint) {
        let (model, endpoint) = try await readyModel(daemon, self)
        let asleep = MachineEndpoint(name: "Laptop", url: URL(string: "http://127.0.0.1:9")!)
        model.machines.add(asleep)
        try keychainTokens.save(TestDaemon.token, asleep.id)
        model.state.sync(endpoints: model.machines.endpoints)
        return (model, endpoint, asleep)
    }
}
