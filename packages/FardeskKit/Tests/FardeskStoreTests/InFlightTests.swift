import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

private struct NoDemoChat: Error {}

/// #383: one in-flight helper turns away a second start of the same action while the first runs.
@MainActor
struct InFlightTests {
    @Test func aKeyRunsOnceUntilItEnds() {
        var running = InFlight<Int>()
        let answers = [running.begin(1), running.begin(1), running.begin(2)]
        #expect(answers == [true, false, true], "the same key is turned away, another key runs next to it")
        running.end(1)
        #expect(!running.contains(1) && running.contains(2))
        let again = running.begin(1)
        #expect(again)
    }

    /// A stuck chat on an online demo computer and the model that shows it; the caller ends the demo.
    private func demoChat() async throws -> (AppModel, SessionRef) {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20)))
        await model.start()
        guard let machine = model.state.machines.first(where: { $0.isOnline && !$0.sessions.isEmpty }), let chat = machine.sessions.first else {
            model.endDemo()
            throw NoDemoChat()
        }
        return (model, SessionRef(machineID: machine.id, sessionID: chat.id))
    }

    /// #567: a second tap, also from another screen, shows the running repair; a tap after it ended starts a new one.
    @Test func twoFixItTapsAtOnceRunOneRepair() async throws {
        let (model, ref) = try await demoChat()
        defer { model.endDemo() }
        model.fixIt(ref)
        let first = try #require(model.repairRun(for: .chat(ref)))
        model.fixIt(ref)
        model.repair(.chat(ref))
        #expect(model.repairs.runs.count == 1 && model.repairRun(for: .chat(ref))?.id == first.id, "one repair, not two")
        let ended = try await RepairWait.until(model, .chat(ref)) { !$0.phase.isActive || $0.phase.helper != nil }
        #expect(ended.id == first.id)
        model.cancelRepair(.chat(ref))
        model.fixIt(ref)
        #expect(model.repairRun(for: .chat(ref))?.id != first.id, "a later tap starts again")
    }

    @Test func twoForkTapsAtOnceStartOneFork() async throws {
        let (model, ref) = try await demoChat()
        defer { model.endDemo() }
        async let first = model.fork(ref)
        async let second = model.fork(ref)
        let started = [await first, await second].compactMap { $0 }
        #expect(started.count == 1, "one fork, not two")
    }
}
