import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation

extension StoreSandbox {
    /// Puts a machine "box" at a local test server's port into the machine list, with a token: the next model talks to it.
    func addBox(port: UInt16) throws -> MachineEndpoint {
        let endpoint = MachineEndpoint(name: "box", url: URL(string: "http://127.0.0.1:\(port)")!)
        var list = try machinesFile.load()
        list.add(endpoint)
        try machinesFile.save(list)
        try keychainTokens.save("token", endpoint.id)
        return endpoint
    }

    /// A started model whose paired machines nobody answers for (port 9 refuses connections): a stream per machine keeps
    /// reconnecting, every call fails with a transport error. Each machine has its own address, so each has its own id.
    @MainActor
    func startedModelWithDeadMachines(_ names: [String]) async throws -> (AppModel, [MachineEndpoint]) {
        let endpoints = names.enumerated().map { index, name in
            MachineEndpoint(name: name, url: URL(string: "http://127.0.0.\(index + 1):9")!)
        }
        try machinesFile.save(MachineList(endpoints: endpoints))
        for endpoint in endpoints { try keychainTokens.save("x", endpoint.id) }
        let model = AppModel(configuration: configuration())
        await model.start()
        return (model, endpoints)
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
