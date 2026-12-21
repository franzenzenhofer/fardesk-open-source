import FardeskClient
import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// There is always one Coordinator (owner, 2026-12-02): on the hub, or on the only computer. The app shows its row
/// whenever a machine reports one (`coordinatorEnabled`), also when that machine is not the first in the list.
@MainActor
struct CoordinatorPlacementTests {
    private let now = Date(timeIntervalSince1970: 10_000)

    /// A machine that answers and reports its Coordinator on or off; `hub` marks it as the hub the way a hub's state does.
    private func machine(_ name: String, address: Int, coordinator: Bool, hub: Bool = false) throws -> MachineState {
        let endpoint = MachineEndpoint(name: name, url: URL(string: "http://100.64.0.\(address):4780")!)
        var state = MachineState(endpoint: endpoint, now: now)
        let report = try Fixtures.decode(Machine.self, "Machine", "macosWithClaude", overriding: ["name": name, "coordinatorEnabled": coordinator])
        state.apply(.hello(machine: report, sessions: []))
        if hub { state.apply(hub: HubMachine(name: name, online: true, hub: true, lastSeen: now)) }
        return state
    }

    @Test("One computer and no hub: its own Coordinator, row and button")
    func oneComputerAlone() throws {
        let only = try machine("Desk", address: 1, coordinator: true)
        #expect(CoordinatorPresentation.defaultMachine(in: [only])?.id == only.id)
        #expect(CoordinatorPresentation.button(machines: [only], tailscaleIsOn: { true }) == .available)
    }

    @Test("No hub: the machine that reports a Coordinator is chosen, also when another one answers first")
    func anyMachineThatReportsOne() throws {
        let off = try machine("Alpha", address: 1, coordinator: false)
        let on = try machine("Beta", address: 2, coordinator: true)
        #expect(CoordinatorPresentation.defaultMachine(in: [off, on])?.id == on.id)
        #expect(CoordinatorPresentation.button(machines: [off, on], tailscaleIsOn: { true }) == .available)
    }

    @Test("The hub runs it: the hub is chosen, wherever it is listed")
    func theHubFirst() throws {
        let member = try machine("Alpha", address: 1, coordinator: false)
        let hub = try machine("Zed", address: 2, coordinator: true, hub: true)
        #expect(CoordinatorPresentation.defaultMachine(in: [member, hub])?.id == hub.id)
    }

    @Test("Turned off on the hub and nowhere else: the hub stays the Coordinator's machine and says it is off (K2)")
    func offOnTheHub() throws {
        let member = try machine("Alpha", address: 1, coordinator: false)
        let hub = try machine("Zed", address: 2, coordinator: false, hub: true)
        #expect(CoordinatorPresentation.defaultMachine(in: [member, hub])?.id == hub.id)
        #expect(CoordinatorPresentation.button(machines: [member, hub], tailscaleIsOn: { true }) == .off(hubName: "Zed"))
    }

    @Test("The words claim no more than the default gives, and say how it was turned off")
    func honestWords() {
        let empty = CoordinatorPresentation.emptyStateText
        #expect(!empty.contains("every tool") && !empty.contains("no permission prompts"), "by default it has no shell and asks as usual")
        #expect(empty.contains("only one"), "it also runs on a computer without a hub")
        for text in [CoordinatorPresentation.offText(machineName: "Desk"), CoordinatorPresentation.offSheetText(hubName: "Desk")] {
            #expect(text.contains("Desk") && text.contains("coordinator.enabled") && text.contains("false"))
        }
    }

    @Test("The demo world: exactly one machine reports a Coordinator, so the demo shows its row")
    func theDemoShowsTheCoordinator() async throws {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20)))
        defer { model.endDemo() }
        await model.start()
        let reporting = model.state.machines.filter { $0.machine?.coordinatorEnabled == true }.map(\.endpoint.name)
        #expect(reporting == ["Studio"])
        #expect(model.coordinatorEnabled && model.offersCoordinator)
        #expect(model.hubMachineID == model.state.machines.first { $0.endpoint.name == "Studio" }?.id)
    }

    @Test("A demo of one computer and no hub: the Coordinator is that computer's")
    func theDemoOfOneComputer() async throws {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20), oneComputer: true))
        defer { model.endDemo() }
        await model.start()
        #expect(model.state.machines.map(\.endpoint.name) == ["Studio"])
        #expect(model.state.machines.allSatisfy { $0.hubInfo == nil }, "no hub")
        #expect(model.coordinatorEnabled && model.offersCoordinator)
        #expect(model.hubMachineID == model.state.machines.first?.id)
        #expect(model.state.machines.first?.sessions.isEmpty == false, "the computer keeps its own chats")
    }
}
