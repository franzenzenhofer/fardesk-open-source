import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

struct PushActionTests {
    private let base = ["machine": "Mac", "sessionId": "s1"]
    private let target = PushTarget(machine: "Mac", sessionID: "s1", requestID: nil)
    private let request = PushTarget(machine: "Mac", sessionID: "s1", requestID: "r1")

    private func parse(_ identifier: String, _ info: [String: String], text: String? = nil, wipeAllowed: Bool = false) -> PushAction? {
        PushAction.parse(actionIdentifier: identifier, userInfo: info, text: text, wipeAllowed: wipeAllowed)
    }

    @Test func tapOpensTheSession() {
        #expect(parse(PushAction.defaultActionIdentifier, base) == .open(target))
        #expect(parse(PushAction.openIdentifier, base) == .open(target))
    }

    @Test func allowAndDenyNeedARequest() {
        let info = base.merging(["requestId": "r1"]) { $1 }
        #expect(parse(PushAction.allowIdentifier, info) == .decide(.allow, request))
        #expect(parse(PushAction.denyIdentifier, info) == .decide(.deny, request))
        #expect(parse(PushAction.allowIdentifier, base) == nil)
        #expect(parse(PushAction.denyIdentifier, base) == nil)
    }

    @Test func replyIsAnAnswerForQuestionsAndAMessageOtherwise() {
        let info = base.merging(["requestId": "r1"]) { $1 }
        #expect(parse(PushAction.replyIdentifier, info, text: "yes") == .answer("yes", request))
        #expect(parse(PushAction.replyIdentifier, base, text: "go on") == .reply("go on", target))
        #expect(parse(PushAction.replyIdentifier, base, text: "") == nil)
        #expect(parse(PushAction.replyIdentifier, base) == nil)
    }

    @Test func aWipeCommandWipesOnlyWhenTheWipeGateAllowedIt() {
        #expect(parse("", ["command": "wipe"], wipeAllowed: true) == .wipe)
        #expect(parse(PushAction.openIdentifier, base.merging(["command": "wipe"]) { $1 }, wipeAllowed: true) == .wipe)
        // The key alone is anybody's to write (SEC-08).
        #expect(parse("", ["command": "wipe"]) == nil)
        #expect(parse(PushAction.openIdentifier, base.merging(["command": "wipe"]) { $1 }) == .open(target))
        #expect(parse("", [:], wipeAllowed: true) == nil)
    }

    @Test func unknownOrIncompletePayloadsAreIgnored() {
        #expect(parse("SOMETHING", base) == nil)
        #expect(parse(PushAction.openIdentifier, ["machine": "Mac"]) == nil)
        #expect(parse(PushAction.openIdentifier, [:]) == nil)
    }
}

@MainActor
struct PushHandlingTests {
    @Test func openResolvesTheMachineByNameAndUnknownMachinesAreIgnored() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint) = try await readyModel(daemon, sandbox)
                let known = PushTarget(machine: "box", sessionID: "s1", requestID: nil)
                let opened = await model.handle(.open(known))
                #expect(opened == SessionRef(machineID: endpoint.id, sessionID: "s1"))
                let unknown = PushTarget(machine: "nope", sessionID: "s1", requestID: "r")
                #expect(await model.handle(.open(unknown)) == nil)
                #expect(await model.handle(.decide(.allow, unknown)) == nil)
                #expect(await model.handle(.answer("x", unknown)) == nil)
                #expect(await model.handle(.reply("x", unknown)) == nil)
                model.stop()
            }
        }
    }

    @Test func wipeLogsOutAndForgetsTokens() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint) = try await readyModel(daemon, sandbox)
                await model.handle(.wipe)
                #expect(model.phase == .loggedOut)
                #expect(try sandbox.keychainTokens.load(endpoint.id) == nil)
            }
        }
    }

    @Test func pairingByLinkStoresTheTokenAndGoesReady() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let model = AppModel(configuration: sandbox.configuration())
                await model.start()
                await model.pair(link: try await PairingLinks.make(for: daemon, name: "paired"))
                #expect(model.phase == .ready)
                #expect(model.machines.endpoints.map(\.name) == ["paired"])
                let id = try #require(model.machines.endpoints.first?.id)
                let stored = try #require(try sandbox.keychainTokens.load(id))
                #expect(stored != TestDaemon.token, "a device token of its own, never the config token")
                model.stop()
            }
        }
    }

    @Test func removingAMachineForgetsItsTokenAndListEntry() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint) = try await readyModel(daemon, sandbox)
                model.removeMachine(id: endpoint.id)
                #expect(model.machines.endpoints.isEmpty)
                #expect(try sandbox.keychainTokens.load(endpoint.id) == nil)
                model.cacheWriter.flush()
                #expect(try sandbox.machinesFile.load().endpoints.isEmpty, "the list is written once the writer has run")
                model.stop()
            }
        }
    }

    @Test func aBrokenLinkShowsAnErrorAndStaysLoggedOut() async throws {
        try await StoreSandbox.with { sandbox in
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            await model.pair(link: "not a link")
            #expect(model.phase == .loggedOut)
            #expect(model.loginError != nil)
        }
    }
}
