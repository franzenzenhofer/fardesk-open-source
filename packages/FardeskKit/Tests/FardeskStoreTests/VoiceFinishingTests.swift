import FardeskStore
import Foundation
import Synchronization
import Testing

/// Dictation has an explicit finishing phase (#416 R04): after Stop the speech finalizer still runs, and until it ends
/// the composer neither takes a new recording nor hands its field back. Each ending belongs to its recording
/// (generation) and to its draft.
struct VoiceFinishingTests {
    @Test func startIsRefusedWhileTheLastRecordingFinishes() {
        var flow = VoiceComposerFlow()
        flow.start()
        let outcome = flow.finish(.send)
        #expect(outcome == .sendNow)
        let restarted = flow.start()
        #expect(!restarted, "the old recording still finishes")
        #expect(!flow.isRecording)
    }

    /// The finalizer answers late, with words or after an error or interruption (the app settles those like Edit): the
    /// ending applies once, then the mic is free again.
    @Test(arguments: [VoiceFinish.send, .edit])
    func aDelayedEndingAppliesOnceThenTheMicIsFree(how: VoiceFinish) {
        var flow = VoiceComposerFlow()
        flow.start()
        let generation = flow.generation
        _ = flow.finish(how)
        #expect(flow.isFinishing && flow.isActive)
        let settled = flow.settle(generation)
        #expect(settled && flow.phase == .idle)
        let again = flow.settle(generation)
        #expect(!again, "one ending per recording")
        let restarted = flow.start()
        #expect(restarted)
    }

    @Test func aDoubleStopGivesOneEnding() {
        var flow = VoiceComposerFlow()
        flow.start()
        let first = flow.finish(.send)
        let second = flow.finish(.send)
        #expect(first == .sendNow && second == nil)
    }

    /// Cancel while finishing ends it at once; the late result of that finish is ignored: exactly one completion.
    @Test func cancelWhileFinishingEndsAtOnceAndTheLateResultIsIgnored() {
        var flow = VoiceComposerFlow()
        flow.start()
        let generation = flow.generation
        _ = flow.finish(.send)
        let cancelled = flow.cancel()
        #expect(cancelled && flow.phase == .idle)
        let late = flow.settle(generation)
        #expect(!late)
        let idleCancel = flow.cancel()
        #expect(!idleCancel)
    }

    @Test func anEndingOfAnOlderRecordingIsIgnored() {
        var flow = VoiceComposerFlow()
        flow.start()
        let old = flow.generation
        _ = flow.finish(.cancel)
        flow.start()
        let current = flow.generation
        _ = flow.finish(.edit)
        let stale = flow.settle(old)
        let fresh = flow.settle(current)
        #expect(!stale && fresh)
    }

    @Test func anEndingGoesToTheDraftItWasStartedFor() {
        let chat = DraftKey.chat(machineID: UUID(), sessionID: "a")
        let other = DraftKey.chat(machineID: UUID(), sessionID: "b")
        #expect(DictationPlacement.of(startedFor: chat, showing: chat) == .field)
        #expect(DictationPlacement.of(startedFor: chat, showing: other) == .draft(chat))
        #expect(DictationPlacement.of(startedFor: chat, showing: nil) == .draft(chat))
        #expect(DictationPlacement.of(startedFor: nil, showing: nil) == .field)
        #expect(DictationPlacement.of(startedFor: nil, showing: other) == .nowhere)
    }

    /// A finalizer that never answers (and ignores cancellation) does not hold the composer: the deadline answers false
    /// without waiting for it. One that answers in time answers true.
    @Test func theFinishingDeadlineDoesNotWaitForAHangingFinalizer() async {
        let held = Mutex<CheckedContinuation<Void, Never>?>(nil)
        let hung = await DictationDeadline.run(within: .milliseconds(50)) {
            await withCheckedContinuation { continuation in held.withLock { $0 = continuation } }
        }
        #expect(!hung)
        let quick = await DictationDeadline.run(within: DictationDeadline.finishing) {}
        #expect(quick)
        let waiting = held.withLock { held in
            let found = held
            held = nil
            return found
        }
        waiting?.resume()
    }
}
