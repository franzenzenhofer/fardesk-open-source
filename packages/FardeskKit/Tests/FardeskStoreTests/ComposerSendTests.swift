import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// Every composer path asks the app lock's send gate before the message reaches the outbox (#331): a reply, a message
/// that resumes a stopped chat, an own answer and the Coordinator's first message.
@MainActor
struct ComposerSendTests {
    /// The gate as a test answers it: says yes or no and keeps what it was asked.
    @MainActor
    private final class Gate {
        let allows: Bool
        var asked: [LockedAction] = []
        init(allows: Bool) { self.allows = allows }
        func confirm(_ action: LockedAction) async -> Bool {
            asked.append(action)
            return allows
        }
    }

    private func withStudio(_ body: (AppModel, SessionRef) async throws -> Void) async throws {
        try await StoreSandbox.with { sandbox in
            let (model, machines) = try await sandbox.startedModelWithDeadMachines(["Studio"])
            try await body(model, SessionRef(machineID: machines[0].id, sessionID: "s1"))
            model.stop()
        }
    }

    @Test(arguments: [false, true])
    func aReplyAndAResumeAskTheGateAndARefusalQueuesNothing(stopped: Bool) async throws {
        try await withStudio { model, ref in
            let refusing = Gate(allows: false)
            let target = ComposerTarget(ref: ref, stopped: stopped, ownAnswer: nil)
            let refused = await model.sendComposed(OutgoingMessage(text: "rm the build folder"), to: target, gate: refusing.confirm)
            #expect(refused == .failed && refusing.asked == [.send])
            #expect(model.outbox.pending(for: ref).isEmpty, "nothing reaches the outbox without the gate")
            let allowing = Gate(allows: true)
            _ = await model.sendComposed(OutgoingMessage(text: "rm the build folder"), to: target, gate: allowing.confirm)
            #expect(allowing.asked == [.send])
            #expect(model.outbox.pending(for: ref).count == 1, "the gate said yes: the outbox has the message")
        }
    }

    @Test func anOwnAnswerAsksTheGateFirst() async throws {
        try await withStudio { model, ref in
            let refusing = Gate(allows: false)
            let target = ComposerTarget(ref: ref, stopped: false, ownAnswer: .plan(requestID: "r1"))
            let result = await model.sendComposed(OutgoingMessage(text: "use the other branch"), to: target, gate: refusing.confirm)
            #expect(result == .failed && refusing.asked == [.send])
        }
    }

    @Test func theCoordinatorsFirstMessageAsksTheGate() async throws {
        try await StoreSandbox.with { sandbox in
            let model = sandbox.hubModel(listing: [HubMachine(name: "Zed", online: true, hub: true)], hub: "Zed")
            let hub = try #require(model.hubMachineID)
            let refusing = Gate(allows: false)
            #expect(!(await model.askCoordinatorComposed(OutgoingMessage(text: "What needs me?"), gate: refusing.confirm)))
            #expect(refusing.asked == [.send])
            #expect(model.outbox.pending(for: .pendingCoordinator(on: hub)).isEmpty)
            let allowing = Gate(allows: true)
            #expect(await model.askCoordinatorComposed(OutgoingMessage(text: "What needs me?"), gate: allowing.confirm))
            #expect(model.outbox.pending(for: .pendingCoordinator(on: hub)).count == 1)
        }
    }
}
