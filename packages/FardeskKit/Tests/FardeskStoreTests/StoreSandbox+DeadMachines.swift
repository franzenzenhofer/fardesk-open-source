import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation

extension StoreSandbox {
    /// Puts a machine ("box" unless named) at a local test server's port into the machine list, with a token: the next
    /// model talks to it.
    func addBox(port: UInt16, name: String = "box") throws -> MachineEndpoint {
        let endpoint = MachineEndpoint(name: name, url: URL(string: "http://127.0.0.1:\(port)")!)
        var list = try machinesFile.load()
        list.add(endpoint)
        try machinesFile.save(list)
        try keychainTokens.save("token", endpoint.id)
        return endpoint
    }

    /// A started model whose paired machines nobody answers for (port 9 refuses connections): a stream per machine keeps
    /// reconnecting, every call fails with a transport error. Each machine has its own address, so each has its own id.
    /// The tokens go into `tokens` (the sandbox keychain unless given), which the model then uses.
    @MainActor
    func startedModelWithDeadMachines(_ names: [String], tokens: TokenStore? = nil) async throws -> (AppModel, [MachineEndpoint]) {
        let endpoints = names.enumerated().map { index, name in
            MachineEndpoint(name: name, url: URL(string: "http://127.0.0.\(index + 1):9")!)
        }
        try machinesFile.save(MachineList(endpoints: endpoints))
        let store = tokens ?? keychainTokens
        for endpoint in endpoints { try store.save("x", endpoint.id) }
        let model = AppModel(configuration: configuration(tokens: store))
        await model.start()
        return (model, endpoints)
    }

    /// A stopped model with one machine, "Studio", that nobody answers for, and a chat on it.
    @MainActor
    func stoppedModelWithDeadChat() async throws -> (AppModel, SessionRef) {
        let (model, machines) = try await startedModelWithDeadMachines(["Studio"])
        model.stop()
        return (model, SessionRef(machineID: machines[0].id, sessionID: "s1"))
    }

    /// A model in hub mode that was told by the hub (at an address nobody answers) which machines it lists. The model is
    /// not started: no stream, no poll; the test applies what it needs.
    @MainActor
    func hubModel(listing machines: [HubMachine], hub: String) -> AppModel {
        let model = AppModel(configuration: configuration())
        model.machines.setHub(HubLink(url: URL(string: "http://127.0.0.1:9")!))
        model.rebuildAccess()
        model.applyHub(HubState(hub: hub, checkedAt: Date(), machines: machines))
        return model
    }
}
