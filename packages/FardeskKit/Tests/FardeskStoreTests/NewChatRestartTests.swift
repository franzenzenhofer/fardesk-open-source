import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Synchronization
import Testing

/// #478: an app killed while a chat was being created knows it at the next start. Nothing goes to the placeholder id,
/// nothing typed is lost, and a start that may have reached the computer is not asked again by itself.
@MainActor
struct NewChatRestartTests {
    private let picture = OutgoingAttachment(source: .data(Data([7, 7, 7])), mediaType: "image/png", filename: "picture-1.png")
    private static let request = NewSessionRequest(cwd: "/work", prompt: nil, worktree: false, model: nil)

    /// A computer; `listed` holds the ids of the chats it has.
    private static func computer(startsEmpty: Bool, listed: ListedChats = ListedChats()) throws -> LateAnswerServer {
        var machine = try JSONSerialization.jsonObject(with: Fixtures.data("Machine", "macosWithClaude")) as? [String: Any] ?? [:]
        if startsEmpty { machine["features"] = ["start-empty"] }
        let info = try JSONSerialization.data(withJSONObject: machine)
        return try LateAnswerServer { request in
            if request.path.hasPrefix("/v1/machine") { return LateAnswerServer.json(info) }
            if request.method == "GET", request.path.hasPrefix("/v1/sessions"), !request.path.hasPrefix("/v1/sessions/") {
                return LateAnswerServer.json(listed.json)
            }
            if request.path.hasSuffix("/attachments") {
                return LateAnswerServer.json(#"{"attachmentId":"a1","path":"/work/a1.png","mediaType":"image/png","bytes":3}"#)
            }
            if request.method == "POST" { return LateAnswerServer.json(#"{"ok":true,"sessionId":"real-1"}"#) }
            return LateAnswerServer.json(#"{"error":{"code":"not_found","message":"no"}}"#, status: "404 Not Found")
        }
    }

    private static func starts(_ server: LateAnswerServer) -> Int {
        server.requests.filter { $0.method == "POST" && $0.path == "/v1/sessions/new" }.count
    }

    private static func messagePosts(_ server: LateAnswerServer) -> [String] {
        server.requests.filter { $0.method == "POST" && $0.path.hasSuffix("/message") }.map(\.path)
    }

    private func started(_ sandbox: StoreSandbox, _ endpoint: MachineEndpoint) async -> AppModel {
        let model = AppModel(configuration: sandbox.configuration())
        await model.start()
        await model.refresh(machine: endpoint.id)
        return model
    }

    private func expectWordsAndPicture(_ model: AppModel, _ ref: SessionRef) throws {
        let message = try #require(model.outbox.pending(for: ref).first, "the message came back")
        #expect(message.text == "build it")
        #expect(try message.message.attachments.first?.bytes() == Data([7, 7, 7]))
    }

    @Test func aChatKilledBeforeItsStartWasAskedWaitsForItsFirstMessageAgain() async throws {
        let server = try Self.computer(startsEmpty: false)
        try await server.inSandbox { sandbox, endpoint in
            let first = await started(sandbox, endpoint)
            first.stop()
            let ref = first.createChat(Self.request, on: endpoint.id)
            #expect(first.newChats[ref] == .waitingForFirstMessage)
            first.outbox.add(OutgoingMessage(text: "build it", attachments: [picture]), to: ref, kind: .reply, at: Date())
            first.outboxKeeper.writer.flush()

            let next = AppModel(configuration: sandbox.configuration())
            await next.start()
            defer { next.stop() }
            #expect(next.newChats[ref] == .waitingForFirstMessage, "\(String(describing: next.newChats[ref]))")
            try expectWordsAndPicture(next, ref)
            await next.flushOutbox(on: endpoint.id)
            #expect(Self.starts(server) == 1, "it starts the chat with its first message")
            #expect(!Self.messagePosts(server).contains { $0.contains(ref.sessionID) }, "no reply to the placeholder")
        }
    }

    @Test func aChatKilledWhileItsStartWasUnansweredIsNotStartedAgainByItself() async throws {
        let server = try Self.computer(startsEmpty: false)
        try await server.inSandbox { sandbox, endpoint in
            let first = await started(sandbox, endpoint)
            let ref = first.createChat(Self.request, on: endpoint.id)
            server.hold({ $0.path == "/v1/sessions/new" }, answering: LateAnswerServer.json(#"{"ok":true,"sessionId":"real-1"}"#))
            _ = await first.submit(OutgoingMessage(text: "build it", attachments: [picture]), to: ref)
            #expect(try await server.waitUntilHeld(), "the start reached the computer")
            first.outboxKeeper.writer.flush()

            // The app is killed here: the next one reads what is on disk while the answer is still out.
            let next = await started(sandbox, endpoint)
            defer { next.stop() }
            guard case .failed = next.newChats[ref] else {
                Issue.record("an unconfirmed start shows as failed, not \(String(describing: next.newChats[ref]))")
                return
            }
            try expectWordsAndPicture(next, ref)
            #expect(next.outbox.pending(for: ref).first?.canRetry == true, "with Try again")
            await next.flushOutbox(on: endpoint.id)
            try await Task.sleep(for: .milliseconds(300))
            #expect(Self.starts(server) == 1, "no second chat on its own")
            #expect(Self.messagePosts(server).isEmpty, "and no reply to the placeholder")
            first.stop()
            server.release()
        }
    }

    @Test func anEmptyChatTheComputerDidCreateTakesTheMessageOnTryAgainWithoutASecondChat() async throws {
        let listed = ListedChats()
        let server = try Self.computer(startsEmpty: true, listed: listed)
        try await server.inSandbox { sandbox, endpoint in
            let first = await started(sandbox, endpoint)
            server.hold({ $0.path == "/v1/sessions/new" }, answering: LateAnswerServer.json(#"{"ok":true,"sessionId":"real-1"}"#))
            let ref = first.createChat(Self.request, on: endpoint.id)
            _ = await first.submit(OutgoingMessage(text: "build it", attachments: [picture]), to: ref)
            #expect(try await server.waitUntilHeld(), "the start reached the computer")
            first.outboxKeeper.writer.flush()
            first.stop()
            listed.add(ref.sessionID, cwd: "/work")

            let next = await started(sandbox, endpoint)
            defer { next.stop() }
            #expect(next.newChats[ref] == nil, "the computer lists it: it is a chat like any other")
            try expectWordsAndPicture(next, ref)
            #expect(Self.messagePosts(server).isEmpty, "the owner decides when it goes")
            let id = try #require(next.outbox.pending(for: ref).first?.id)
            await next.retryDelivery(id)?.value
            #expect(Self.messagePosts(server) == ["/v1/sessions/\(ref.sessionID)/message"])
            #expect(Self.starts(server) == 1)
            server.release()
        }
    }

    /// An outbox written by a build without `start` loads (see `SentAfterRestartTests`); a build without it reads one with.
    @Test func anOlderBuildReadsAnOutboxThatHoldsAStart() throws {
        var outbox = Outbox()
        let ref = SessionRef(machineID: UUID(), sessionID: "s1")
        outbox.add(OutgoingMessage(text: "build it"), to: ref, kind: .reply, at: Date(timeIntervalSince1970: 1_800_000_000))
        let start = NewChatStart(request: Self.request, name: "", asked: true)
        let (index, _) = OutboxKeeper.index(of: outbox.messages, limit: OutboxKeeper.byteLimit, onDisk: [:], starts: [ref: start])
        let written = try FardeskJSON.makeEncoder().encode(index)
        struct OldRecord: Decodable {
            let text: String
            let state: KeptMessageState
        }
        struct OldIndex: Decodable { let messages: [OldRecord] }
        #expect(try FardeskJSON.makeDecoder().decode(OldIndex.self, from: written).messages.map(\.text) == ["build it"])
        #expect(try FardeskJSON.makeDecoder().decode(OutboxIndex.self, from: written) == index)
    }
}

/// The chats a `computer` lists, added while it runs.
final class ListedChats: Sendable {
    private let chats = Mutex<[SessionSummary]>([])

    func add(_ id: String, cwd: String) {
        let request = NewSessionRequest(cwd: cwd, prompt: nil, worktree: false, model: nil)
        chats.withLock { $0.append(SessionSummary.newChat(id: id, request: request, at: Date())) }
    }

    var json: Data { (try? FardeskJSON.makeEncoder().encode(chats.withLock { $0 })) ?? Data("[]".utf8) }
}
