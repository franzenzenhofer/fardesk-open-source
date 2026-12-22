import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The order of a send (#577): the unlock first, then the outbox, and only then the draft goes.
@MainActor
struct SendTapTests {
    /// A prompt that stays open until the test answers it, and what happened in which order.
    @MainActor
    private final class Scene {
        var steps: [String] = []
        var fieldHoldsTheMessage = true
        private var answer: CheckedContinuation<Bool, Never>?

        func prompt(_ action: LockedAction) async -> Bool {
            steps.append("asked")
            return await withCheckedContinuation { answer = $0 }
        }

        func reply(_ allowed: Bool) async {
            while answer == nil { await Task.yield() }
            answer?.resume(returning: allowed)
            answer = nil
        }

        var tapSteps: SendTap.Steps {
            SendTap.Steps(
                save: { self.steps.append("draft saved") },
                isStillThere: { self.fieldHoldsTheMessage },
                leave: { self.steps.append("left the field") }
            )
        }
    }

    @Test func withoutAPromptTheFieldEmptiesAtTheTap() {
        let scene = Scene()
        #expect(SendTap().begin(promptAhead: false, gate: scene.prompt, steps: scene.tapSteps) == nil)
        #expect(scene.steps == ["left the field"])
    }

    @Test func theFieldKeepsTheMessageUntilThePromptIsAnswered() async {
        let scene = Scene()
        let tap = SendTap()
        let open = tap.begin(promptAhead: true, gate: scene.prompt, steps: scene.tapSteps)
        while !scene.steps.contains("asked") { await Task.yield() }
        #expect(scene.steps == ["draft saved", "asked"], "nothing left the field while the prompt is open")
        #expect(tap.begin(promptAhead: true, gate: scene.prompt, steps: scene.tapSteps) == nil, "a second tap opens no second prompt")
        await scene.reply(true)
        await open?.value
        #expect(scene.steps == ["draft saved", "asked", "left the field"])
    }

    @Test(arguments: [(false, true), (true, false)])
    func aRefusalOrAnotherChatInTheFieldSendsNothing(allowed: Bool, stillThere: Bool) async {
        let scene = Scene()
        let tap = SendTap()
        let open = tap.begin(promptAhead: true, gate: scene.prompt, steps: scene.tapSteps)
        scene.fieldHoldsTheMessage = stillThere
        await scene.reply(allowed)
        await open?.value
        #expect(scene.steps == ["draft saved", "asked"])
        let next = tap.begin(promptAhead: false, gate: scene.prompt, steps: scene.tapSteps)
        #expect(next == nil && scene.steps.last == "left the field", "the next tap works again")
    }

    /// One prompt per send: the unlock of the tap also covers the check inside `sendComposed`. The draft on disk is there
    /// while the prompt is open and goes only once the outbox has the message.
    @Test func onePromptThenTheOutboxThenTheDraftGoes() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, machines) = try await sandbox.startedModelWithDeadMachines(["Studio"])
            defer { model.stop() }
            let ref = SessionRef(machineID: machines[0].id, sessionID: "s1")
            let key = DraftKey(ref)
            var lock = ActionGate()
            var prompts = 0
            let gate: SendGate = { action in
                guard lock.needsUnlock(action, mode: .onlyForActions, at: .seconds(100)) else { return true }
                prompts += 1
                #expect(model.drafts.text(key) == "ship it", "the draft is there while the prompt is open")
                #expect(model.outbox.pending(for: ref).isEmpty)
                lock.recordUnlock(at: .seconds(100))
                return true
            }
            model.drafts.setText("ship it", for: key)
            var delivery: Task<AppModel.SubmitResult, Never>?
            let steps = SendTap.Steps(save: { model.drafts.flush() }, isStillThere: { true }, leave: {
                delivery = Task {
                    let target = ComposerTarget(ref: ref, stopped: false, ownAnswer: nil)
                    return await model.sendComposed(OutgoingMessage(text: "ship it"), to: target, gate: gate)
                }
            })
            let ahead = lock.needsUnlock(.send, mode: .onlyForActions, at: .seconds(100))
            await SendTap().begin(promptAhead: ahead, gate: gate, steps: steps)?.value
            #expect(await delivery?.value == .sent)
            #expect(model.outbox.pending(for: ref).count == 1 && model.drafts.text(key).isEmpty, "the outbox took the message and its draft along")
            #expect(prompts == 1, "one prompt per send")
        }
    }
}
