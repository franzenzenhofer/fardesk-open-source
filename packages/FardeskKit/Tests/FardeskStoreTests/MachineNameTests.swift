import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// Machine display names (#149): the configured name stays the identity, the display name is what is shown.
@MainActor
struct MachineNameTests {
    private let endpoint = MachineEndpoint(name: "Studio", url: URL(string: "http://127.0.0.1:1")!)
    private let now = Date(timeIntervalSince1970: 10_000)

    private func demoModel() throws -> AppModel {
        AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20)))
    }

    private func machine(_ model: AppModel, _ name: String) throws -> MachineState {
        try #require(model.state.machines.first { $0.endpoint.name == name })
    }

    @Test func aMachineWithoutADisplayNameIsShownUnderItsConfiguredName() throws {
        var state = MachineState(endpoint: endpoint)
        #expect(state.shownName == "Studio")
        state.apply(.hello(machine: try Fixtures.machine(), sessions: []))
        #expect(state.shownName == "Studio")
        #expect(MachinePresentation(machine: state, now: now).name == "Studio")
    }

    @Test func theDisplayNameOfTheMachineFactsIsShownAndTheIdentityStays() throws {
        var state = MachineState(endpoint: endpoint)
        state.apply(.hello(machine: try Fixtures.machine("withDisplayName"), sessions: []))
        #expect(state.shownName == "Office Mac")
        #expect(state.endpoint.name == "Studio", "routes, pairings and the saved order keep the configured name")
        #expect(MachinePresentation(machine: state, now: now).name == "Office Mac")
        #expect(state.machine?.supports(.machineDisplayName) == true)
    }

    @Test func theHubsDisplayNameIsShownBeforeTheMachineFactsArrive() {
        var state = MachineState(endpoint: endpoint)
        state.apply(hub: HubMachine(name: "Studio", online: true, displayName: "Office Mac"))
        #expect(state.shownName == "Office Mac")
        #expect(MachinePresentation(machine: state, now: now).name == "Office Mac")
    }

    @Test func clearingTheNameInTheMachineFactsWinsOverAStaleHubAnswer() throws {
        var state = MachineState(endpoint: endpoint)
        state.apply(hub: HubMachine(name: "Studio", online: true, displayName: "Office Mac"))
        state.apply(.hello(machine: try Fixtures.machine("withDisplayName").withDisplayName(nil), sessions: []))
        #expect(state.shownName == "Studio")
    }

    @Test func aHubChangeOfTheDisplayNameCountsAsAChangeOfWhatIsShown() {
        let plain = HubMachine(name: "Studio", online: true)
        #expect(!plain.sameDisplay(as: HubMachine(name: "Studio", online: true, displayName: "Office Mac")))
        #expect(plain.sameDisplay(as: HubMachine(name: "Studio", online: true)))
    }

    @Test func renamingADemoMachineShowsTheNewNameEverywhereAndClearsAgain() async throws {
        let model = try demoModel()
        defer { model.endDemo() }
        await model.start()
        let studio = try machine(model, "Studio")
        #expect(await model.renameMachine(studio.id, to: "  Office Mac ") == nil)
        let renamed = try machine(model, "Studio")
        #expect(renamed.shownName == "Office Mac")
        #expect(renamed.endpoint.name == "Studio")
        #expect(MachinePresentation(machine: renamed, now: now).name == "Office Mac")
        #expect(OnlineMachine(state: renamed).name == "Office Mac")
        #expect(await model.renameMachine(studio.id, to: "   ") == nil)
        #expect(try machine(model, "Studio").shownName == "Studio")
    }

    @Test func aNameAnotherMachineHasIsRefusedWithTheMachinesOwnWords() async throws {
        let model = try demoModel()
        defer { model.endDemo() }
        await model.start()
        let studio = try machine(model, "Studio")
        let laptop = try machine(model, "Laptop")
        #expect(await model.renameMachine(studio.id, to: "Office Mac") == nil)
        let sameDisplay = try #require(await model.renameMachine(laptop.id, to: "office mac"))
        #expect(sameDisplay.contains("Another machine is already called"))
        let sameConfigured = try #require(await model.renameMachine(laptop.id, to: "STUDIO"))
        #expect(sameConfigured.contains("Another machine is already called"))
        #expect(try machine(model, "Laptop").shownName == "Laptop")
        let tooLong = try #require(await model.renameMachine(laptop.id, to: String(repeating: "x", count: 41)))
        #expect(tooLong.contains("at most 40"))
    }

    @Test func theRenameBodyAlwaysCarriesTheNameKey() throws {
        let cleared = try String(decoding: FardeskJSON.makeEncoder().encode(MachineNameRequest(name: nil)), as: UTF8.self)
        #expect(cleared == #"{"name":null}"#)
        let set = try String(decoding: FardeskJSON.makeEncoder().encode(MachineNameRequest(name: "Office Mac")), as: UTF8.self)
        #expect(set == #"{"name":"Office Mac"}"#)
        #expect(MachineDisplayName.clean("  Office  ") == "Office")
        #expect(MachineDisplayName.clean(" \n ") == nil)
    }

    @Test func aMachineOlderThanTheFeatureDecodesWithoutADisplayName() throws {
        let machine = try Fixtures.machine()
        #expect(machine.displayName == nil)
        #expect(!machine.supports(.machineDisplayName))
    }
}
