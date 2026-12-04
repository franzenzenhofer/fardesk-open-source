import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// H3: a transport failure is a wait, not the end of the message.
@MainActor
struct AutomaticResendTests {
    private static func failedAttempts(_ model: AppModel) -> Int {
        model.configuration.telemetry.pending.filter { $0.message.hasPrefix("send the message: failed") }.count
    }

    @Test func aMessageThatFailedOnTheWireGoesOutAgainWithoutAnyTap() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, machines) = try await sandbox.startedModelWithDeadMachines(["dead"])
            let ref = SessionRef(machineID: machines[0].id, sessionID: "s1")
            _ = await model.submit(OutgoingMessage(text: "hello again"), to: ref)
            let triedAgain = try await waitUntil { await MainActor.run { Self.failedAttempts(model) >= 3 } }
            #expect(triedAgain, "attempt after attempt, with no tap on Retry")
            #expect(model.outbox.pending(for: ref).first?.canRetry == false, "a transport failure is a wait, not a refusal")
            model.stop()
        }
    }

    /// M34: one chain of deliveries per chat, so a text cannot overtake the picture message sent before it.
    @Test func messagesOfOneChatGoOutOneAfterTheOtherAndOtherChatsStayIndependent() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, machines) = try await sandbox.startedModelWithDeadMachines(["dead"])
            let first = SessionRef(machineID: machines[0].id, sessionID: "s1")
            let second = SessionRef(machineID: machines[0].id, sessionID: "s2")
            _ = await model.submit(OutgoingMessage(text: "the picture"), to: first)
            _ = await model.submit(OutgoingMessage(text: "and the text"), to: first)
            _ = await model.submit(OutgoingMessage(text: "another chat"), to: second)
            #expect(Set(model.deliveryChains.keys) == [first, second], "one chain per chat, not one task per message")
            let ordered = model.outbox.pending(for: first).map(\.text)
            #expect(ordered == ["the picture", "and the text"])
            model.stop()
        }
    }

    @Test func retryOnAQueuedMessageSendsItAgainAndKeepsIt() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, machines) = try await sandbox.startedModelWithDeadMachines(["dead"])
            let ref = SessionRef(machineID: machines[0].id, sessionID: "s1")
            _ = await model.submit(OutgoingMessage(text: "hello"), to: ref)
            let waiting = try await waitUntil { await MainActor.run { Self.failedAttempts(model) >= 1 } }
            #expect(waiting)
            let id = try #require(model.outbox.pending(for: ref).first?.id)
            let before = Self.failedAttempts(model)
            model.retry(id)
            #expect(model.outbox.message(id) != nil, "retry does not drop a queued message")
            let again = try await waitUntil { await MainActor.run { Self.failedAttempts(model) > before } }
            #expect(again)
            model.stop()
        }
    }
}
