import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// One notice system: a notice lives in its own place (a session's feed or the list) and never follows the user.
@MainActor
struct NoticesTests {
    private let ref = SessionRef(machineID: UUID(), sessionID: "s1")
    private let other = SessionRef(machineID: UUID(), sessionID: "s2")

    @Test func aSessionNoticeShowsOnlyInItsSession() async throws {
        let model = AppModel(configuration: try StoreSandbox().configuration())
        model.showNotice(.running("end the chat", machine: "Linux"), in: .session(ref))
        #expect(model.notices[.session(ref)]?.text == "End the chat on Linux...")
        #expect(model.notices[.session(other)] == nil)
        #expect(model.notices[.list] == nil, "nothing on the list")
    }

    @Test func leavingASessionClearsWhatWasSaidThereButNotWhatStillRuns() async throws {
        let model = AppModel(configuration: try StoreSandbox().configuration())
        model.showNotice(.failed("stop the chat", machine: "Linux", reason: "gone"), in: .session(ref))
        let step = model.beginStep(ref, "Loading...")
        model.failStep(ref, step, reason: "no answer")
        #expect(model.failureSignal == 1)
        model.leaveSession(ref)
        #expect(model.notices[.session(ref)] == nil, "a failure does not wait on a screen the user left")
        #expect(model.stepLogs[ref] == nil, "a failed step log does not stay over the feed forever")
        model.showNotice(.running("end the chat", machine: "Linux"), in: .session(other))
        model.beginStep(other, "Ending...")
        model.leaveSession(other)
        #expect(model.notices[.session(other)] != nil && model.stepLogs[other]?.isRunning == true, "running work stays")
    }

    @Test func aDoneNoticeGoesAwayByItselfAFailureStaysUntilDismissed() async throws {
        let model = AppModel(configuration: try StoreSandbox().configuration())
        model.showNotice(.succeeded("stop the chat", machine: "Linux"), in: .session(ref))
        model.showNotice(.failed("stop the chat", machine: "Linux", reason: "gone"), in: .list)
        // Wait for the real condition: on a loaded machine the clearing task runs later than the linger time.
        let deadline = ContinuousClock.now + .seconds(NoticeClock.onScreen + 30)
        while model.notices[.session(ref)] != nil, ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(50))
        }
        #expect(model.notices[.session(ref)] == nil)
        #expect(model.notices[.list]?.state == .failed)
        model.dismissNotice(in: .list)
        #expect(model.notices[.list] == nil)
    }

    @Test func aLoadThatWorksLaterRemovesTheOldLoadFailureAndACancelledLoadSaysNothing() async throws {
        let model = AppModel(configuration: try StoreSandbox().configuration())
        let failed = model.beginStep(ref, "\(AppModel.loadingStepPrefix) 50 rows from Linux...")
        model.failStep(ref, failed, reason: "the machine did not answer")
        let resume = model.beginStep(ref, "Resuming the chat on Linux...")
        model.failStep(ref, resume, reason: "refused")
        model.stepLogs[ref]?.dropFailures(matching: AppModel.loadingStepPrefix)
        #expect(model.stepLogs[ref]?.steps.map(\.text) == ["Resuming the chat on Linux..."], "only the stale load failure goes")
        let cancelled = model.beginStep(other, "\(AppModel.loadingStepPrefix) 50 rows from Linux...")
        model.dropStep(other, cancelled)
        #expect(model.stepLogs[other] == nil, "a cancelled open leaves no line")
    }

    @Test func tellSpeaksOnTheList() async throws {
        let model = AppModel(configuration: try StoreSandbox().configuration())
        model.tell("No machine yet", failed: false)
        #expect(model.notices[.list]?.state == .info)
    }

    /// "Copied" shows in the chat it happened in, not on a list the user does not see (#202).
    @Test func aCopyInAChatIsSaidInThatChat() async throws {
        let model = AppModel(configuration: try StoreSandbox().configuration())
        model.tell("Copied the whole chat", failed: false, in: .session(ref))
        #expect(model.notices[.session(ref)]?.text == "Copied the whole chat")
        #expect(model.notices[.list] == nil && model.notices[.session(other)] == nil)
    }

    @Test func aNewNoticeReplacesTheCurrentOneAndAForgottenMachineTakesItsNoticesAlong() async throws {
        let model = AppModel(configuration: try StoreSandbox().configuration())
        model.showNotice(.running("end the chat", machine: "Linux"), in: .session(ref))
        model.tell("Copied the message", failed: false, in: .session(ref))
        #expect(model.notices[.session(ref)]?.text == "Copied the message", "one notice per place: the new one replaces it")
        model.showNotice(.failed("stop the chat", machine: "Linux", reason: "gone"), in: .session(ref))
        model.tell("No machine yet", failed: false)
        model.forgetMachineInMemory(ref.machineID)
        #expect(model.notices[.session(ref)] == nil && model.noticeClocks[.session(ref)] == nil)
        #expect(model.notices[.list]?.text == "No machine yet", "the list keeps its own")
        model.dismissNotice(in: .list)
        #expect(model.notices[.list] == nil && model.noticeClocks[.list] == nil && model.noticeClears[.list] == nil)
    }
}
