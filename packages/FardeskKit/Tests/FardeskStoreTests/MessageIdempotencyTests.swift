import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// A real local HTTP server that plays one machine's `POST /v1/sessions/:id/message`: the first call fails,
/// the next ones are delivered. Every request is recorded.
private final class MessageServer: @unchecked Sendable {
    private let server: LocalHTTPServer

    init(failFirst: Bool) throws {
        let calls = ChangeCounter()
        server = try LocalHTTPServer { request in
            // Only message calls count: the app may post telemetry first, and that must not use up the one failure.
            let isMessage = request.method == "POST" && request.path.hasSuffix("/message")
            if isMessage { calls.bump() }
            if failFirst, isMessage, calls.value == 1 {
                return LocalHTTPResponse(status: "500 Internal Server Error", body: Data(#"{"error":{"code":"internal","message":"lost"}}"#.utf8))
            }
            return LocalHTTPResponse(body: Data(#"{"ok":true}"#.utf8))
        }
    }

    func start(for sandbox: StoreSandbox) async throws -> MachineEndpoint {
        try await server.start()
        return try sandbox.addBox(port: server.port)
    }

    func stop() { server.stop() }

    var messageBodies: [Data] {
        server.requests.filter { $0.method == "POST" && $0.path.hasSuffix("/message") }.map(\.body)
    }
}

struct MessageRequestWireTests {
    @Test func encodesTheClientMessageIdAndDecodesWithoutIt() throws {
        let sent = MessageRequest(text: "hi", clientMessageId: "5C7F0C9A-2B1E-4D63-9E0B-1A2B3C4D5E6F")
        let json = try String(decoding: JSONEncoder().encode(sent), as: UTF8.self)
        #expect(json.contains(#""clientMessageId":"5C7F0C9A-2B1E-4D63-9E0B-1A2B3C4D5E6F""#))
        let old = try JSONDecoder().decode(MessageRequest.self, from: Data(#"{"text":"hi"}"#.utf8))
        #expect(old.clientMessageId == nil && old.text == "hi")
        #expect(try String(decoding: JSONEncoder().encode(MessageRequest(text: "hi")), as: UTF8.self) == #"{"text":"hi"}"#, "absent on the wire when none")
    }
}

@MainActor
struct MessageIdempotencyTests {
    @Test func aResendCarriesTheSameClientMessageIdAsTheFirstAttempt() async throws {
        let machine = try MessageServer(failFirst: true)
        defer { machine.stop() }
        try await StoreSandbox.with { sandbox in
            let endpoint = try await machine.start(for: sandbox)
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            model.stop()
            let ref = SessionRef(machineID: endpoint.id, sessionID: "s1")
            _ = await model.submit(OutgoingMessage(text: "do it once"), to: ref)
            let tried = try await waitUntil {
                await MainActor.run { machine.messageBodies.count == 1 && model.outbox.pending(for: ref).first?.isInFlight == false }
            }
            #expect(tried, "the first attempt reached the machine and ended")
            let pending = try #require(model.outbox.pending(for: ref).first)
            #expect(pending.state != .delivered, "the first answer was lost")
            model.retry(pending.id)
            let delivered = try await waitUntil { await MainActor.run { model.outbox.pending(for: ref).first?.state == .delivered } }
            #expect(delivered)
            let ids = try machine.messageBodies.map { body in
                try #require(JSONDecoder().decode(MessageRequest.self, from: body).clientMessageId)
            }
            #expect(ids.count == 2, "one attempt and one resend")
            #expect(Set(ids) == [pending.clientMessageId], "both carry the id made when the message was queued")
            #expect(UUID(uuidString: pending.clientMessageId) != nil)
        }
    }

    @Test func everyQueuedMessageGetsItsOwnId() {
        var outbox = Outbox()
        let ref = SessionRef(machineID: UUID(), sessionID: "s")
        let first = outbox.add(OutgoingMessage(text: "a"), to: ref, kind: .reply, at: Date())
        let second = outbox.add(OutgoingMessage(text: "a"), to: ref, kind: .reply, at: Date())
        #expect(outbox.message(first)?.clientMessageId != outbox.message(second)?.clientMessageId)
    }
}
