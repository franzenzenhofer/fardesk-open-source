import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #325: the Coordinator's prompt carries its outbox id, the same on every try, so a computer that got the prompt but
/// whose answer was lost runs it once (daemon: `src/server/coordinatorDedupe.test.ts`).
@MainActor
struct CoordinatorRetryIdTests {
    @Test func theIdIsOnTheWireOnlyWhenThereIsOne() throws {
        let asked = CoordinatorRequest(prompt: "hi", clientMessageId: "5C7F0C9A-2B1E-4D63-9E0B-1A2B3C4D5E6F")
        #expect(String(decoding: try JSONEncoder().encode(asked), as: UTF8.self).contains(#""clientMessageId":"5C7F0C9A-2B1E-4D63-9E0B-1A2B3C4D5E6F""#))
        #expect(String(decoding: try JSONEncoder().encode(CoordinatorRequest(prompt: "hi")), as: UTF8.self) == #"{"prompt":"hi"}"#)
        let old = try JSONDecoder().decode(CoordinatorRequest.self, from: Data(#"{"prompt":"hi"}"#.utf8))
        #expect(old.clientMessageId == nil)
    }

    @Test func theCoordinatorPromptCarriesTheOutboxId() async throws {
        let machine = try LocalHTTPServer { request in
            guard request.method == "POST", request.path == "/v1/coordinator" else {
                return LocalHTTPResponse(status: "404 Not Found", body: Data(#"{"error":{"code":"not_found","message":"no such route"}}"#.utf8))
            }
            return LocalHTTPResponse(body: Data(#"{"sessionId":"c1"}"#.utf8))
        }
        try await machine.start()
        defer { machine.stop() }
        try await StoreSandbox.with { sandbox in
            let box = try sandbox.addBox(port: machine.port)
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            model.askCoordinatorQueued("What needs me?", on: box.id)
            let id = try #require(model.outbox.pending(for: .pendingCoordinator(on: box.id)).first?.clientMessageId)
            let asked = try await waitUntil { machine.requests.contains { $0.path == "/v1/coordinator" } }
            #expect(asked)
            let body = try #require(machine.requests.first { $0.path == "/v1/coordinator" }?.body)
            let sent = try #require(try JSONSerialization.jsonObject(with: body) as? [String: Any])
            #expect(sent["prompt"] as? String == "What needs me?")
            #expect(sent["clientMessageId"] as? String == id, "the id the message got when it was queued")
            model.stop()
        }
    }
}
