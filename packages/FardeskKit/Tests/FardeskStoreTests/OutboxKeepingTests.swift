import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// A machine behind a hub that is away: until `comeBack()` the hub refuses every message with 503 `machine_offline` (what
/// an older hub says, and a new hub to an app that does not ask it to keep the message); then it takes them.
/// The bodies of the message calls the machine took.
private final class Taken: @unchecked Sendable {
    private let lock = NSLock()
    private var bodies: [Data] = []
    var all: [Data] { lock.withLock { bodies } }
    func add(_ body: Data) { lock.withLock { bodies.append(body) } }
}

private final class AwayMachine: Sendable {
    private let server: LocalHTTPServer
    /// Counts to 1 when the computer is back.
    private let back = ChangeCounter()
    private let took = Taken()

    init() throws {
        let back = self.back
        let took = self.took
        server = try LocalHTTPServer { request in
            guard request.method == "POST", request.path.hasSuffix("/message") else {
                return LocalHTTPResponse(body: Data(#"{"ok":true}"#.utf8))
            }
            guard back.value > 0 else {
                let refusal = #"{"error":{"code":"machine_offline","message":"box is offline: asleep; last seen never"}}"#
                return LocalHTTPResponse(status: "503 Service Unavailable", body: Data(refusal.utf8))
            }
            took.add(request.body)
            return LocalHTTPResponse(body: Data(#"{"ok":true}"#.utf8))
        }
    }

    func comeBack() { back.bump() }
    func stop() { server.stop() }

    /// Listens, and puts the machine into the sandbox's machine list.
    func start(for sandbox: StoreSandbox) async throws -> MachineEndpoint {
        try await server.start()
        return try sandbox.addBox(port: server.port)
    }

    /// The messages that reached the machine (not the refused tries), with their client message ids.
    var taken: [MessageRequest] {
        took.all.compactMap { try? JSONDecoder().decode(MessageRequest.self, from: $0) }
    }

    /// Whether every message call asked the hub to keep the message.
    var everyMessageAskedTheHub: Bool {
        let calls = server.requests.filter { $0.method == "POST" && $0.path.hasSuffix("/message") }
        return !calls.isEmpty && calls.allSatisfy { $0.headers.first { $0.key.lowercased() == "x-fardesk-hub-queue" }?.value == "1" }
    }
}

/// #261: a message the computer did not take yet is kept on this device's disk too, so a killed app, a swipe or a reboot of
/// the phone loses nothing; it leaves the file only once the computer (or the hub) took it.
@MainActor
struct OutboxKeepingTests {
    private func written(_ model: AppModel) {
        model.stop()
        model.outboxKeeper.writer.flush()
    }

    @Test func aMessageQueuedWhileTheComputerIsAwayIsStillThereAfterARelaunchAndGoesOutWhenItIsBack() async throws {
        let machine = try AwayMachine()
        defer { machine.stop() }
        try await StoreSandbox.with { sandbox in
            let endpoint = try await machine.start(for: sandbox)
            let ref = SessionRef(machineID: endpoint.id, sessionID: "s1")
            let first = AppModel(configuration: sandbox.configuration())
            await first.start()
            _ = await first.submit(OutgoingMessage(text: "kept across a restart"), to: ref)
            let waits = try await waitUntil { await MainActor.run { first.outbox.pending(for: ref).first?.state == .queued(waitingFor: "box") } }
            #expect(waits, "the hub said the computer is away: the message waits")
            let id = try #require(first.outbox.pending(for: ref).first?.clientMessageId)
            written(first)

            // The app is killed and started again: a new model on the same folders.
            let second = AppModel(configuration: sandbox.configuration())
            await second.start()
            let kept = try #require(second.outbox.pending(for: ref).first, "the message came back from the disk")
            #expect(kept.text == "kept across a restart" && kept.clientMessageId == id)
            #expect(kept.state == .queued(waitingFor: "box"), "it says what it waits for")
            #expect(kept.deliveryFooter.caption == .words("Waiting for box"))

            machine.comeBack()
            await second.flushOutbox(on: endpoint.id)
            #expect(machine.taken.map(\.clientMessageId) == [id], "sent once, under the id it had before the restart")
            #expect(machine.taken.map(\.text) == ["kept across a restart"])
            #expect(machine.everyMessageAskedTheHub, "every send asks a hub to keep it")
            written(second)

            let third = AppModel(configuration: sandbox.configuration())
            await third.start()
            #expect(third.outbox.pending(for: ref).isEmpty, "the computer took it: it left the file")
            third.stop()
        }
    }

    @Test func aMessageWithAPictureKeepsThePictureAndAFailedOneStaysFailedAfterARelaunch() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, machines) = try await sandbox.startedModelWithDeadMachines(["Studio"])
            let ref = SessionRef(machineID: machines[0].id, sessionID: "s1")
            let picture = OutgoingAttachment(source: .data(Data([7, 7, 7])), mediaType: "image/png", filename: "picture-1.png")
            let withPicture = model.outbox.add(OutgoingMessage(text: "look", attachments: [picture]), to: ref, kind: .reply, at: Date())
            model.outbox.set(withPicture, .queued(waitingFor: "Studio"))
            let failed = model.outbox.add(OutgoingMessage(text: "refused"), to: ref, kind: .reply, at: Date())
            model.outbox.set(failed, .failed("no session s1"))
            written(model)

            let next = AppModel(configuration: sandbox.configuration())
            await next.start()
            let messages = next.outbox.pending(for: ref)
            #expect(messages.map(\.text) == ["look", "refused"], "both, in the order they were written")
            #expect(try messages.first?.message.attachments.first?.bytes() == Data([7, 7, 7]))
            #expect(messages.first?.message.attachments.first?.filename == "picture-1.png")
            #expect(messages.last?.state == .failed("no session s1"), "a failed message keeps its reason and its Retry")
            next.stop()
        }
    }

    /// #322: a fresh install pairs (the outbox was never loaded on that way to ready); a message that failed after it
    /// is still on the disk for the next start.
    @Test func aMessageThatFailedAfterTheFirstPairingIsKeptForTheNextStart() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let model = AppModel(configuration: sandbox.configuration())
                await model.start()
                #expect(model.phase == .loggedOut, "a fresh install")
                await model.pair(link: try await PairingLinks.make(for: daemon, name: "box"))
                #expect(model.phase == .ready)
                let machine = try #require(model.machines.endpoints.first)
                let ref = SessionRef(machineID: machine.id, sessionID: "no-such-chat")
                _ = await model.submit(OutgoingMessage(text: "kept after pairing"), to: ref)
                let failed = try await waitUntil { await MainActor.run { model.outbox.pending(for: ref).first?.canRetry == true } }
                #expect(failed, "the computer refused it: Not sent, with Retry")
                written(model)

                let next = AppModel(configuration: sandbox.configuration())
                await next.start()
                let kept = try #require(next.outbox.pending(for: ref).first, "the failed message came back from the disk")
                #expect(kept.text == "kept after pairing" && kept.canRetry)
                next.stop()
            }
        }
    }

    /// #324: a reply typed into a notification is a message like every other: it waits in the outbox while the computer
    /// is away and goes once, under its client message id, when it is back. Before, it was sent once and lost on failure.
    @Test func aReplyFromANotificationWaitsInTheOutboxAndGoesOnceWhenTheComputerIsBack() async throws {
        let away = try AwayMachine()
        defer { away.stop() }
        try await StoreSandbox.with { sandbox in
            let box = try await away.start(for: sandbox)
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            let chat = SessionRef(machineID: box.id, sessionID: "s1")
            let opened = await model.handle(.reply("from the lock screen", PushTarget(machine: "box", sessionID: "s1", requestID: nil)))
            #expect(opened == chat)
            let waits = try await waitUntil { await MainActor.run { model.outbox.pending(for: chat).first?.state == .queued(waitingFor: "box") } }
            #expect(waits, "the computer is away: the reply waits in the outbox")
            let id = try #require(model.outbox.pending(for: chat).first?.clientMessageId)
            away.comeBack()
            await model.flushOutbox(on: box.id)
            #expect(away.taken.map(\.text) == ["from the lock screen"], "it went once")
            #expect(away.taken.map(\.clientMessageId) == [id])
            model.stop()
        }
    }

    /// The banner's reply action returns to iOS, which may suspend the app: the first try is over by then (#324).
    @Test func aReplyFromANotificationHasReachedAnAnsweringComputerWhenTheActionReturns() async throws {
        let machine = try AwayMachine()
        defer { machine.stop() }
        machine.comeBack()
        try await StoreSandbox.with { sandbox in
            _ = try await machine.start(for: sandbox)
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            await model.handle(.reply("typed on the lock screen", PushTarget(machine: "box", sessionID: "s1", requestID: nil)))
            #expect(machine.taken.map(\.text) == ["typed on the lock screen"], "the computer took it before the action returned")
            model.stop()
        }
    }

    @Test func aFactoryResetTakesTheKeptOutboxFromTheDisk() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, machines) = try await sandbox.startedModelWithDeadMachines(["Studio"])
            let ref = SessionRef(machineID: machines[0].id, sessionID: "s1")
            let id = model.outbox.add(OutgoingMessage(text: "not yet sent"), to: ref, kind: .reply, at: Date())
            model.outbox.set(id, .queued(waitingFor: "Studio"))
            model.outboxKeeper.writer.flush()
            #expect(FileManager.default.fileExists(atPath: sandbox.outbox.directory.path))
            let name = "fardesk.tests.\(UUID().uuidString)"
            let settings = SavedSettings(defaults: try #require(UserDefaults(suiteName: name)), domain: name)
            await model.resetFardesk(apnsToken: nil, settings: settings)
            model.outboxKeeper.writer.flush()
            #expect(model.outbox.messages.isEmpty)
            #expect(!FileManager.default.fileExists(atPath: sandbox.outbox.directory.path), "the outbox folder left the disk")
        }
    }

    @Test func aMessageTheHubKeepsSaysSoAndFollowsWhatTheHubSays() async throws {
        let ref = SessionRef(machineID: UUID(), sessionID: "s1")
        var outbox = Outbox()
        let delivered = outbox.add(OutgoingMessage(text: "a"), to: ref, kind: .reply, at: Date())
        let refused = outbox.add(OutgoingMessage(text: "b"), to: ref, kind: .reply, at: Date())
        let waiting = outbox.add(OutgoingMessage(text: "c"), to: ref, kind: .reply, at: Date())
        for id in [delivered, refused, waiting] { outbox.set(id, .keptOnHub("Linux")) }
        #expect(outbox.message(waiting)?.deliveryFooter.caption == .words("Kept on Linux"))
        #expect(outbox.message(waiting)?.deliveryFooter.mark == .kept)
        let at = Date()
        let list = [
            HubMessageOutcome(clientMessageId: try #require(outbox.message(delivered)?.clientMessageId), machine: "box", sessionId: "s1", state: .delivered, at: at),
            HubMessageOutcome(clientMessageId: try #require(outbox.message(refused)?.clientMessageId), machine: "box", sessionId: "s1", state: .failed, reason: "no session s1", at: at),
            HubMessageOutcome(clientMessageId: try #require(outbox.message(waiting)?.clientMessageId), machine: "box", sessionId: "s1", state: .held, at: at),
        ]
        outbox.applyHubOutcomes(list)
        #expect(outbox.message(delivered)?.state == .delivered, "the computer took it: one grey check")
        #expect(outbox.message(refused)?.state == .failed("no session s1"), "refused for good: red, with its reason and Retry")
        #expect(outbox.message(refused)?.canRetry == true)
        #expect(outbox.message(waiting)?.state == .keptOnHub("Linux"))
        outbox.applyHubOutcomes([])
        #expect(outbox.message(waiting)?.state == .failed(Outbox.hubForgot("Linux")), "a hub that no longer knows it: never silent")
    }

    @Test func aMessageToAnAwayComputerBehindTheHubIsKeptOnTheHub() async throws {
        try await HubRig.with { rig in
            try await StoreSandbox.with { sandbox in
                let model = try await sandbox.startedHubModel(for: rig)
                let dead = HubIdentity.machineID(name: HubRig.deadName)
                let listed = try await waitUntil { await MainActor.run { model.machines.endpoints.contains { $0.id == dead } } }
                #expect(listed)
                let ref = SessionRef(machineID: dead, sessionID: "s-away")
                _ = await model.submit(OutgoingMessage(text: "for later"), to: ref)
                let kept = try await waitUntil { await MainActor.run { model.outbox.pending(for: ref).first?.state == .keptOnHub(HubRig.hubName) } }
                #expect(kept, "the hub answered 202: it keeps the message")
                let held = try await rig.hubAPI.hubMessages()
                #expect(held.messages.map(\.state) == [.held])
                model.stop()
            }
        }
    }
}
