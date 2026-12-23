import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// The hub goes away and comes back while the app runs: two REAL daemons, a hub and its stand-in, and a really paired app.
@MainActor
struct StandInTests {
    private var hubID: UUID { HubIdentity.machineID(name: StandInRig.hubName) }
    private var standInID: UUID { HubIdentity.machineID(name: StandInRig.standInName) }
    private func coordinator(on machineID: UUID) -> SessionRef { SessionRef(machineID: machineID, sessionID: SessionSummary.coordinatorID) }

    private func withPairedModel(hubFailureGrace: TimeInterval = 0, _ body: @MainActor (AppModel, StandInRig, StoreSandbox) async throws -> Void) async throws {
        try await StandInRig.with { rig in
            try await StoreSandbox.with { sandbox in
                let model = try await sandbox.pairedModel(for: rig, hubFailureGrace: hubFailureGrace)
                defer { model.stop() }
                try await until("the Coordinator is on the hub", model) { $0.coordinatorRef == coordinator(on: hubID) && $0.machineIsOnline(standInID) }
                try await body(model, rig, sandbox)
            }
        }
    }

    private func until(_ what: String, _ model: AppModel, _ condition: @MainActor (AppModel) -> Bool) async throws {
        try await eventually(what, timeout: .seconds(20), every: .milliseconds(50)) { condition(model) }
    }

    private func listedOnline(_ model: AppModel, _ id: UUID) -> Bool? { model.state.machines.first { $0.id == id }?.hubInfo?.online }
    private func messages(_ model: AppModel, on machineID: UUID) -> [PendingMessage] { model.outbox.pending(for: coordinator(on: machineID)) }

    @Test func theFirstMessageGoesToAChatNoComputerListsYet() async throws {
        try await withPairedModel { model, _, _ in
            let ref = coordinator(on: hubID)
            #expect(model.coordinatorSession == nil && model.coordinatorIsEmpty, "nothing was said: the app shows its own row and what the chat can do")
            _ = await model.submit(OutgoingMessage(text: "What needs me?"), to: ref)
            try await until("the hub lists the chat", model) { $0.coordinatorSession != nil && !$0.coordinatorIsEmpty }
            #expect(model.coordinatorRef == ref)
        }
    }

    @Test func theStandInTakesOverByItselfAndTheHubTakesItBack() async throws {
        try await withPairedModel { model, rig, _ in
            let computers = model.machines.endpoints
            await rig.hub.stopServer()
            try await until("the Coordinator is on the stand-in", model) { $0.coordinatorRef == coordinator(on: standInID) && $0.machineIsOnline(standInID) }
            #expect(model.hubStatus == .standIn(name: StandInRig.standInName))
            #expect(model.hubBannerText == "The hub (hub-box) does not answer. Studio stands in for it until it is back.")
            #expect(model.coordinatorAccess == .available && model.coordinatorEnabled)
            #expect(model.coordinatorMachineName == StandInRig.standInName)
            #expect(!model.machineIsOnline(hubID))
            #expect(model.machines.endpoints == computers, "no computer is forgotten or renamed")
            #expect(model.pairOtherDeviceMachine(nil) == nil, "a new device pairs with the hub, not with its stand-in")
            #expect(!model.updatesOnHub, "the app hands an update on itself")

            try await rig.hub.launch()
            try await until("the Coordinator is on the hub again", model) { $0.coordinatorRef == coordinator(on: hubID) && $0.hubStatus == .reachable }
            #expect(model.hubDisplayName == StandInRig.hubName)
            #expect(model.phase == .ready && model.machines.endpoints == computers)
        }
    }

    @Test func aMessageToTheCoordinatorFollowsItsChat() async throws {
        try await withPairedModel { model, rig, _ in
            await rig.hub.stopServer()
            _ = await model.submit(OutgoingMessage(text: "What needs me right now?"), to: coordinator(on: hubID))
            try await until("the stand-in took the message", model) { messages($0, on: standInID).map(\.state) == [.delivered] }
            #expect(messages(model, on: hubID).isEmpty)
        }
    }

    @Test func aMessageTheHubHadTakenIsFoundInTheCopyAndNotSentAgain() async throws {
        try await withPairedModel { model, rig, _ in
            let id = model.outbox.add(OutgoingMessage(text: "Ship the game on Friday."), to: coordinator(on: hubID), kind: .reply, at: Date())
            model.outbox.computerTook(id, waitsForTurn: false)
            try await rig.say("Ship the game on Friday.")
            await rig.hub.stopServer()
            try await until("the Coordinator is on the stand-in", model) { $0.coordinatorRef == coordinator(on: standInID) }
            try await until("the message is known to have arrived", model) { $0.outbox.message(id) == nil }
            #expect(messages(model, on: standInID).isEmpty && messages(model, on: hubID).isEmpty)
        }
    }

    @Test func theChatKeepsItsRowsOnTheScreenWhenItsComputerChanges() async throws {
        try await withPairedModel { model, rig, _ in
            try await rig.say("Answered on the hub.", as: .assistant)
            await model.openSession(coordinator(on: hubID))
            let rows = model.feeds.feed(for: coordinator(on: hubID)).activities.map(\.id)
            #expect(rows.count == 1)
            await rig.hub.stopServer()
            try await until("the Coordinator is on the stand-in", model) { $0.coordinatorRef == coordinator(on: standInID) }
            #expect(model.feeds.feed(for: coordinator(on: standInID)).activities.map(\.id).starts(with: rows), "nothing is loaded and nothing is blank")
            await model.openSession(coordinator(on: standInID))
            #expect(model.feeds.feed(for: coordinator(on: standInID)).activities.map(\.id).starts(with: rows), "the copy on the stand-in has the same rows")
            #expect(await model.forgetCoordinator())
            #expect(model.feeds.feed(for: coordinator(on: hubID)).activities.isEmpty, "forgotten under the other computer too")
        }
    }

    @Test func aStandInThatFallsAsleepIsNotSaidToStandIn() async throws {
        try await withPairedModel(hubFailureGrace: 60) { model, rig, _ in
            await rig.hub.stopServer()
            try await until("the stand-in took over", model) { $0.hubStatus == .standIn(name: StandInRig.standInName) }
            await rig.standIn.stopServer()
            try await until("nobody stands in", model) { $0.hubStatus == .connecting }
            #expect(model.access.standIn == nil)
        }
    }

    @Test func pairingAgainGetsNewKeys() async throws {
        try await withPairedModel { model, rig, sandbox in
            let slot = HubIdentity.tokenID(hub: rig.standIn.url)
            let before = try sandbox.keychainTokens.load(slot)
            #expect(await model.pair(link: try await PairingLinks.make(for: rig.hub, name: StandInRig.hubName, hub: true)) == .paired)
            try await eventually("a new key", timeout: .seconds(20), every: .milliseconds(50)) { try sandbox.keychainTokens.load(slot) != before }
        }
    }

    @Test func aComputerTheStandInDoesNotReachIsShownOffline() async throws {
        try await StoreSandbox.with { sandbox in
            let hub = HubLink(url: URL(string: "http://127.0.0.1:9")!)
            let model = AppModel(configuration: sandbox.configuration(hub: hub))
            model.machines.setHub(hub)
            let online = { (names: [String]) in HubState(hub: names[0], checkedAt: Date(), machines: names.map { HubMachine(name: $0, online: true, hub: $0 == names[0]) }) }
            model.applyHub(online([StandInRig.hubName, StandInRig.standInName, "Laptop"]))
            let laptop = HubIdentity.machineID(name: "Laptop")
            #expect(listedOnline(model, laptop) == true)
            model.access = model.access.through(HubStandIn(name: StandInRig.standInName, url: URL(string: "http://127.0.0.1:10")!))
            model.applyHub(online([StandInRig.standInName, StandInRig.hubName]))
            #expect(listedOnline(model, laptop) == false)
            #expect(model.machines.endpoints.count == 3, "and it stays in the list")
            model.stop()
        }
    }

    @Test func aStandInThatRefusesTheKeyNeverSignsThisDeviceOut() async throws {
        try await withPairedModel { model, rig, sandbox in
            _ = try await rig.standIn.api().revoke(device: nil)
            await rig.hub.stopServer()
            try await until("the hub counts as away", model) { $0.hubStatus?.isUnreachable == true }
            try await Task.sleep(for: .seconds(1))
            #expect(model.phase == .ready && model.access.standIn == nil)
            #expect(try sandbox.keychainTokens.load(HubIdentity.tokenID(hub: rig.hub.url)) != nil, "the login of the hub stays")
            try await rig.hub.launch()
            try await until("the hub answers again", model) { $0.hubStatus == .reachable }
        }
    }

    @Test func theStandInsAndTheirKeysSurviveARestartOfTheApp() async throws {
        try await withPairedModel { model, rig, sandbox in
            model.stop()
            await rig.hub.stopServer()
            let again = AppModel(configuration: sandbox.configuration(hub: rig.hub.link))
            defer { again.stop() }
            await again.start()
            #expect(again.machines.standIns?.map(\.name) == [StandInRig.standInName])
            try await until("a start without the hub finds the stand-in", again) { $0.coordinatorRef == coordinator(on: standInID) && $0.machineIsOnline(standInID) }
        }
    }

    @Test func aHubWithoutStandInsLeavesNoKeyBehind() async throws {
        try await StoreSandbox.with { sandbox in
            let model = AppModel(configuration: sandbox.configuration(hub: HubLink(url: URL(string: "http://127.0.0.1:9")!)))
            let url = URL(string: "http://127.0.0.1:10")!
            model.noteStandIns([HubStandIn(name: StandInRig.standInName, url: url)])
            try sandbox.keychainTokens.save("key", HubIdentity.tokenID(hub: url))
            model.noteStandIns(nil)
            #expect(model.machines.standIns == nil)
            #expect(try sandbox.keychainTokens.load(HubIdentity.tokenID(hub: url)) == nil)
        }
    }
}
