import FardeskClient
import FardeskFixtures
import FardeskModels
import Foundation
import Testing

@testable import FardeskStore

/// #230: a message that is on its way when the app goes to the background keeps the app awake until its answer came,
/// so it is not frozen half way (one send "took" 964 s, until the app came back).
@MainActor
struct SendsOnTheirWayTests {
    private let ref = SessionRef(machineID: UUID(), sessionID: "s1")

    @Test func theOutboxSaysWhenAMessageIsOnItsWay() {
        var outbox = Outbox()
        #expect(!outbox.hasSendsOnTheirWay)
        let id = outbox.add(OutgoingMessage(text: "Run the tests again."), to: ref, kind: .reply, at: Date())
        #expect(!outbox.hasSendsOnTheirWay, "a queued message is not on its way yet")
        _ = outbox.startAttempt(id, at: Date())
        #expect(outbox.hasSendsOnTheirWay)
        outbox.set(id, .sent)
        #expect(!outbox.hasSendsOnTheirWay)
    }

    @Test func theBackgroundWaitIsASendsOwnTimeLessAMargin() {
        #expect(AppModel.sendsOnTheirWayWait == .seconds(25))
        #expect(AppModel.sendsOnTheirWayWait < .seconds(FardeskAPI.sendTimeout))
    }

    @Test func theWaitEndsAtOnceWhenNothingIsOnItsWay() async throws {
        try await StoreSandbox.with { sandbox in
            let model = AppModel(configuration: sandbox.configuration())
            let clock = ContinuousClock()
            let started = clock.now
            await model.sendsOnTheirWayEnd(within: .seconds(5))
            #expect(clock.now - started < .seconds(1))
        }
    }

    /// A model with one message on its way; returns the message id.
    private func modelSending(_ sandbox: StoreSandbox) -> (AppModel, UUID) {
        let model = AppModel(configuration: sandbox.configuration())
        let id = model.outbox.add(OutgoingMessage(text: "Run the tests again."), to: ref, kind: .reply, at: Date())
        _ = model.outbox.startAttempt(id, at: Date())
        return (model, id)
    }

    @Test func theWaitEndsWhenTheAnswerCameAndNeverLastsLongerThanItsLimit() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, id) = modelSending(sandbox)
            let clock = ContinuousClock()
            var started = clock.now
            // No answer: the wait gives up at its limit.
            await model.sendsOnTheirWayEnd(within: .milliseconds(300), step: .milliseconds(50))
            #expect(clock.now - started >= .milliseconds(300))
            #expect(clock.now - started < .seconds(3))
            // The answer comes while the app waits: the wait ends then.
            started = clock.now
            Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(150))
                model.outbox.set(id, .sent)
            }
            await model.sendsOnTheirWayEnd(within: .seconds(10), step: .milliseconds(50))
            #expect(clock.now - started < .seconds(3))
            #expect(!model.outbox.hasSendsOnTheirWay)
        }
    }

    /// A cancelled wait (the system took the background time back) ends at once instead of spinning to its limit.
    @Test func aCancelledWaitEndsAtOnce() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, _) = modelSending(sandbox)
            let clock = ContinuousClock()
            let started = clock.now
            let wait = Task { await model.sendsOnTheirWayEnd(within: .seconds(10), step: .milliseconds(50)) }
            wait.cancel()
            await wait.value
            #expect(clock.now - started < .seconds(2), "ended after \(clock.now - started)")
        }
    }
}
