import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #454: a message typed while the chat is already being resumed waits for that resume. A real local server holds the
/// resume answer, as a slow computer does.
@MainActor
struct QueuedBehindResumeTests {
    nonisolated private static let stopped = "stopped"

    private static func computer() throws -> LateAnswerServer {
        try LateAnswerServer.machine(sessions: Data("[]".utf8)) { request in
            if request.path.hasSuffix("/resume") { return LateAnswerServer.json(#"{"sessionId":"resumed"}"#) }
            if request.path.hasSuffix("/message") { return LateAnswerServer.json(#"{"ok":true}"#) }
            return nil
        }
    }

    /// Runs `body` with a started model whose resume of the stopped chat waits for `server.release()`.
    private func withHeldResume(
        _ answer: LocalHTTPResponse, _ body: (AppModel, SessionRef, LateAnswerServer) async throws -> Void
    ) async throws {
        let server = try Self.computer()
        try await server.asStudio { model, endpoint in
            server.hold({ $0.path.hasSuffix("/resume") }, answering: answer)
            try await body(model, SessionRef(machineID: endpoint.id, sessionID: Self.stopped), server)
        }
    }

    private func type(_ text: String, into ref: SessionRef, of model: AppModel) async throws -> Task<AppModel.SubmitResult, Never> {
        let before = model.outbox.pending(for: ref).count
        let typing = Task { await model.resumeAndSend(OutgoingMessage(text: text), in: ref) }
        try await eventually("the bubble of \(text)", timeout: .seconds(5), every: .milliseconds(5)) {
            model.outbox.pending(for: ref).count == before + 1
        }
        return typing
    }

    /// The texts the computer got, in the order they arrived, once `count` are there.
    private func sent(_ count: Int, by server: LateAnswerServer) async throws -> [String] {
        try await eventually("\(count) messages at the computer", timeout: .seconds(5), every: .milliseconds(5)) {
            server.requests.filter { $0.path.hasSuffix("/message") }.count >= count
        }
        return try server.requests.filter { $0.path.hasSuffix("/message") }.map { request in
            #expect(request.path == "/v1/sessions/resumed/message", "it goes to the resumed chat")
            return try #require(JSONSerialization.jsonObject(with: request.body) as? [String: Any])["text"] as? String ?? ""
        }
    }

    private func resumes(_ server: LateAnswerServer) -> Int {
        server.requests.filter { $0.path.hasSuffix("/resume") }.count
    }

    private let resumedAnswer = LateAnswerServer.json(#"{"sessionId":"resumed"}"#)

    @Test func twoMessagesWaitForOneResumeAndArriveOnceInTapOrder() async throws {
        try await withHeldResume(resumedAnswer) { model, ref, server in
            let first = try await type("first words", into: ref, of: model)
            #expect(try await server.waitUntilHeld())
            let second = try await type("second words", into: ref, of: model)
            #expect(model.outbox.pending(for: ref).map(\.statusLabel) == ["Resuming the chat...", "Resuming the chat..."])
            server.release()
            let resumed = SessionRef(machineID: ref.machineID, sessionID: "resumed")
            #expect(await first.value == .cleared(resumed))
            #expect(await second.value == .cleared(resumed))
            #expect(try await sent(2, by: server) == ["first words", "second words"])
            #expect(resumes(server) == 1)
        }
    }

    @Test func aRefusedResumeKeepsBothMessagesToRetry() async throws {
        let refusal = LateAnswerServer.json(#"{"error":{"code":"conflict","message":"no"}}"#, status: "409 Conflict")
        try await withHeldResume(refusal) { model, ref, server in
            let first = try await type("first words", into: ref, of: model)
            #expect(try await server.waitUntilHeld())
            let second = try await type("second words", into: ref, of: model)
            server.release()
            #expect(await first.value == .sent)
            #expect(await second.value == .sent)
            #expect(model.outbox.pending(for: ref).map(\.canRetry) == [true, true])
            #expect(model.outbox.pending(for: ref).map(\.text) == ["first words", "second words"])
            #expect(resumes(server) == 1)
        }
    }

    @Test func aWaitingMessageThatWasDiscardedIsNotSent() async throws {
        try await withHeldResume(resumedAnswer) { model, ref, server in
            let first = try await type("first words", into: ref, of: model)
            #expect(try await server.waitUntilHeld())
            let second = try await type("second words", into: ref, of: model)
            model.discard(try #require(model.outbox.pending(for: ref).last).id)
            server.release()
            _ = await (first.value, second.value)
            #expect(try await sent(1, by: server) == ["first words"])
            try await Task.sleep(for: .milliseconds(100))
            #expect(try await sent(1, by: server) == ["first words"])
        }
    }

    @Test func aMessageTypedWhileTheResumeButtonRunsGoesAfterIt() async throws {
        try await withHeldResume(resumedAnswer) { model, ref, server in
            let button = Task { await model.resume(ref) }
            #expect(try await server.waitUntilHeld())
            let typed = try await type("typed meanwhile", into: ref, of: model)
            server.release()
            let resumed = SessionRef(machineID: ref.machineID, sessionID: "resumed")
            #expect(await button.value == resumed)
            #expect(await typed.value == .cleared(resumed))
            #expect(try await sent(1, by: server) == ["typed meanwhile"])
            #expect(resumes(server) == 1)
        }
    }
}
