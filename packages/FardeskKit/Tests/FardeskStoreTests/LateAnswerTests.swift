import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #340: an answer that arrives late, after the owner forgot its machine or after a newer answer, changes nothing:
/// no chat comes back from the dead, no live stream is closed, no notice about a machine that is gone.
@MainActor
struct LateAnswerTests {
    nonisolated private static let sessionID = "s1"

    /// A machine that answers its overview with an empty list and everything else with "not found".
    private static func emptyMachine() throws -> LateAnswerServer {
        try LateAnswerServer.machine(sessions: Data("[]".utf8))
    }

    /// A started model with `server` as its one machine ("Studio").
    private func model(_ server: LateAnswerServer, _ sandbox: StoreSandbox) async throws -> (AppModel, MachineEndpoint) {
        try await server.start()
        let endpoint = try sandbox.addBox(port: server.port, name: "Studio")
        let model = AppModel(configuration: sandbox.configuration())
        await model.start()
        return (model, endpoint)
    }

    @Test func aCatchUpThatAnswersAfterForgetBringsBackNoFeedAndNoFile() async throws {
        let server = try Self.emptyMachine()
        defer { server.stop() }
        try await StoreSandbox.with { sandbox in
            let (model, endpoint) = try await model(server, sandbox)
            let ref = SessionRef(machineID: endpoint.id, sessionID: Self.sessionID)
            model.feeds.markOpened(ref)
            server.hold({ $0.path.hasPrefix("/v1/sessions/\(Self.sessionID)/activity") }, answering: .init(body: try Fixtures.data("ActivityPage", "everyActivityKind")))

            model.catchUpOpenChats(on: endpoint.id)
            #expect(try await server.waitUntilHeld(), "the catch-up read reached the machine")
            model.removeMachine(id: endpoint.id)
            server.release()

            let cameBack = try await waitUntil(timeout: .seconds(2)) { await MainActor.run { model.feeds.boxCount > 0 } }
            model.flushFeeds()
            model.cacheWriter.flush()
            #expect(!cameBack && model.feeds.boxCount == 0, "the forgotten machine's chat is not in memory again")
            #expect(sandbox.cache.loadFeed(machineID: ref.machineID, sessionID: ref.sessionID) == nil, "and not on disk again")
            model.stop()
        }
    }

    @Test func aLateOverviewOfAForgottenMachineRaisesNoNotice() async throws {
        let server = try Self.emptyMachine()
        defer { server.stop() }
        try await StoreSandbox.with { sandbox in
            let (model, endpoint) = try await model(server, sandbox)
            let machine = try Fixtures.data("Machine", "macosWithClaude")
            server.hold({ $0.path.hasPrefix("/v1/machine") }, answering: LateAnswerServer.json(machine))
            #expect(model.notices[.list] == nil && model.lastError == nil)

            let refresh = Task { await model.refresh(machine: endpoint.id) }
            #expect(try await server.waitUntilHeld(), "the overview read reached the machine")
            model.removeMachine(id: endpoint.id)
            server.release()
            await refresh.value

            #expect(model.notices[.list] == nil && model.lastError == nil, "no notice about a machine that is gone: \(String(describing: model.notices[.list]))")
            model.stop()
        }
    }

    // MARK: A read that is older than the machine (#483)

    /// An open chat whose newest page is on its way; the machine is forgotten, and with `addedAgain` paired again under
    /// the same id, before it answers. The old read brings back nothing; a fresh open works.
    @Test(arguments: [false, true])
    func anOpenReadThatAnswersAfterForgetBringsBackNothing(addedAgain: Bool) async throws {
        let page = try Fixtures.data("ActivityPage", "everyActivityKind")
        let path = "/v1/sessions/\(Self.sessionID)/activity"
        let server = try LateAnswerServer.machine(sessions: Data("[]".utf8)) { $0.path.hasPrefix(path) ? LateAnswerServer.json(page) : nil }
        defer { server.stop() }
        try await StoreSandbox.with { sandbox in
            let (model, endpoint) = try await model(server, sandbox)
            let ref = SessionRef(machineID: endpoint.id, sessionID: Self.sessionID)
            server.hold({ $0.path.hasPrefix(path) }, answering: LateAnswerServer.json(page))

            let open = Task { await model.openSession(ref) }
            #expect(try await server.waitUntilHeld(), "the open read reached the machine")
            model.removeMachine(id: endpoint.id)
            if addedAgain { try add(endpoint, to: model, sandbox) }
            server.release()
            await open.value
            model.flushFeeds()
            model.cacheWriter.flush()

            #expect(model.feeds.boxCount == 0, "no rows of the old read in memory")
            #expect(sandbox.cache.loadFeed(machineID: ref.machineID, sessionID: ref.sessionID) == nil, "nor on disk")
            #expect(model.stepLogs[ref] == nil, "and no step line about it")
            if addedAgain {
                await model.openSession(ref)
                #expect(!model.feeds.feed(for: ref).activities.isEmpty, "a fresh open succeeds")
            }
            model.stop()
        }
    }

    private func add(_ endpoint: MachineEndpoint, to model: AppModel, _ sandbox: StoreSandbox) throws {
        model.suspendConnections()
        try sandbox.keychainTokens.save("token", endpoint.id)
        model.machines.add(endpoint)
        model.access.tokenCache.invalidate()
        model.state.sync(endpoints: model.machines.endpoints)
        model.connectAll()
    }

    // MARK: A send that runs while its machine is forgotten (#480)

    /// A computer that takes files and messages for the chat.
    private static func takingMachine() throws -> LateAnswerServer {
        try LateAnswerServer.machine(sessions: Data("[]".utf8)) { request in
            if request.path.hasSuffix("/attachments") { return stored }
            return request.path.hasSuffix("/message") ? LateAnswerServer.json(#"{"ok":true}"#) : nil
        }
    }

    nonisolated private static var stored: LocalHTTPResponse {
        LateAnswerServer.json(#"{"attachmentId":"a1","path":"/work/a1.png","mediaType":"image/png","bytes":3}"#)
    }

    nonisolated private static func messagePosts(_ server: LateAnswerServer) -> Int {
        server.requests.filter { $0.method == "POST" && $0.path.hasSuffix("/message") }.count
    }

    @Test func forgettingAMachineWhileAPictureUploadsSendsNoTextAndLeavesTheOthersAlone() async throws {
        let studio = try Self.takingMachine()
        let laptop = try Self.takingMachine()
        defer {
            studio.stop()
            laptop.stop()
        }
        try await studio.start()
        try await laptop.start()
        try await StoreSandbox.with { sandbox in
            let first = try sandbox.addBox(port: studio.port, name: "Studio")
            let second = try sandbox.addBox(port: laptop.port, name: "Laptop")
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            studio.hold({ $0.path.hasSuffix("/attachments") }, answering: Self.stored)
            let picture = OutgoingAttachment(source: .data(Data([1, 2, 3])), mediaType: "image/png", filename: "picture-1.png")
            let ref = SessionRef(machineID: first.id, sessionID: Self.sessionID)
            _ = await model.submit(OutgoingMessage(text: "with a picture", attachments: [picture]), to: ref)
            _ = await model.submit(OutgoingMessage(text: "behind it"), to: ref)
            let id = try #require(model.outbox.pending(for: ref).first?.id)
            #expect(try await studio.waitUntilHeld(), "the upload reached the machine")

            model.removeMachine(id: first.id)
            studio.release()

            let other = SessionRef(machineID: second.id, sessionID: Self.sessionID)
            _ = await model.submit(OutgoingMessage(text: "for the laptop", attachments: [picture]), to: other)
            let arrived = try await waitUntil { Self.messagePosts(laptop) == 1 }
            #expect(arrived, "the other machine still takes messages")
            let posted = try await waitUntil(timeout: .seconds(1)) { Self.messagePosts(studio) > 0 }
            #expect(!posted, "no text of the forgotten machine goes out")
            #expect(model.uploads.transfer(id) == nil, "and its progress ring is gone")
            model.stop()
        }
    }

    // MARK: Hub

    nonisolated private static let hubMachine = "Studio"

    nonisolated private static func hubAnswer(online: Bool) -> LocalHTTPResponse {
        let problem = online ? "null" : #""no answer""#
        return LateAnswerServer.json(#"{"hub":"Hub","checkedAt":"2026-11-25T09:30:00.000Z","machines":[{"name":"\#(hubMachine)","online":\#(online),"hub":true,"lastSeen":null,"latencyMs":1,"problem":\#(problem),"detail":null,"sessions":0,"waiting":0,"working":0}]}"#)
    }

    @Test func anOlderHubAnswerThatLandsLastKeepsTheNewerOnlineStateAndStream() async throws {
        let hub = try LateAnswerServer { _ in Self.hubAnswer(online: true) }
        try await hub.asHub { model in
            let machineID = HubIdentity.machineID(name: Self.hubMachine)
            #expect(model.streams[machineID] != nil, "the online member streams")

            hub.hold({ $0.path == "/v1/hub" }, answering: Self.hubAnswer(online: false))
            let older = Task { await model.pollHub() }
            let arrived = try await hub.waitUntilHeld()
            #expect(arrived, "the older poll reached the hub")
            await model.pollHub()
            hub.release()
            await older.value

            #expect(try model.state.machine(id: machineID).hubInfo?.online == true, "the newer answer stands")
            #expect(model.streams[machineID] != nil, "and the stream it keeps stays open")
        }
    }
}
