import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #255: a chat that waits at a dialog of its terminal refuses typed text (409). While it still waits there, however
/// old it is, the message waits too and goes once, after the dialog is gone.
@MainActor
struct SendAtDialogTests {
    nonisolated private static let chat = "old-chat"

    /// A computer whose one chat refuses typed text while `dialog` says so.
    private static func computer(_ waitsAt: String, dialog: Flag) throws -> LateAnswerServer {
        let overrides: [String: any Sendable] = ["id": chat, "startedAt": "2026-01-01T00:00:00.000Z"]
        let session = try Fixtures.session(waitsAt, overriding: overrides)
        let list = try FardeskJSON.makeEncoder().encode([session])
        let server = try LateAnswerServer.machine(sessions: list) { request in
            guard request.path.hasSuffix("/message") else { return nil }
            if dialog.isUp {
                return LateAnswerServer.json(#"{"error":{"code":"conflict","message":"a question is open"}}"#, status: "409 Conflict")
            }
            return LateAnswerServer.json(#"{"ok":true}"#)
        }
        // The event stream stays unanswered while the test runs: the computer counts as reachable, so the app tries
        // again by itself. A refused stream would show it offline.
        server.hold({ $0.path.hasPrefix("/v1/stream") }, answering: LateAnswerServer.json("{}", status: "404 Not Found"))
        return server
    }

    private func posts(_ server: LateAnswerServer) -> [String] {
        server.requests.filter { $0.path.hasSuffix("/message") }.compactMap { request in
            (try? JSONSerialization.jsonObject(with: request.body) as? [String: Any])?["clientMessageId"] as? String
        }
    }

    /// The app with one message, tried once, in the chat of `server`.
    private func afterOneTry(on server: LateAnswerServer, _ body: (AppModel, UUID) async throws -> Void) async throws {
        try await server.asStudio { model, endpoint in
            let ref = SessionRef(machineID: endpoint.id, sessionID: Self.chat)
            await model.refresh(machine: endpoint.id)
            _ = try #require(model.session(ref), "the computer lists the chat")
            let id = model.outbox.add(OutgoingMessage(text: "first words"), to: ref, kind: .reply, at: Date())
            await model.deliver(id)
            try await body(model, id)
        }
    }

    @Test func aMessageToAnOldChatStillAtItsDialogWaitsAndGoesOnceWhenTheDialogIsGone() async throws {
        let dialog = Flag()
        let server = try Self.computer("waitingTerminal", dialog: dialog)
        try await afterOneTry(on: server) { model, id in
            #expect(model.outbox.message(id)?.state == .queued(waitingFor: PendingMessage.chatNotReady))
            try await eventually("it tries again while the dialog is up", timeout: .seconds(5), every: .milliseconds(10)) {
                posts(server).count >= 3
            }
            #expect(model.outbox.message(id)?.canRetry == false, "never shown as failed")

            dialog.close()
            try await eventually("the message goes out", timeout: .seconds(5), every: .milliseconds(10)) {
                model.outbox.message(id)?.state == .delivered
            }
            let sent = posts(server).count
            try await Task.sleep(for: .milliseconds(500))
            #expect(posts(server).count == sent, "and is not sent again")
            #expect(Set(posts(server)).count == 1, "every try is the same message")
        }
    }

    @Test func aRefusalFromAnOldChatThatWaitsAtNoDialogStaysFinal() async throws {
        let server = try Self.computer("working", dialog: Flag())
        try await afterOneTry(on: server) { model, id in
            #expect(model.outbox.message(id)?.canRetry == true)
            #expect(posts(server).count == 1)
        }
    }
}

/// Whether the dialog is still up; the test closes it.
private final class Flag: @unchecked Sendable {
    private let lock = NSLock()
    private var up = true

    var isUp: Bool { lock.withLock { up } }

    func close() { lock.withLock { up = false } }
}
