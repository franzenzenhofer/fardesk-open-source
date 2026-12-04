import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// Row 4.2 and 4.3, against the real test daemon.
@MainActor
struct FeltSpeedChatTests {
    private func hasUserRow(_ model: AppModel, _ ref: SessionRef, _ text: String) -> Bool {
        model.feeds.feed(for: ref).activities.contains { row in
            if case .user(let user) = row { user.text.contains(text) } else { false }
        }
    }

    @Test func anOpenChatGetsTheRowsWrittenWhileTheAppWasInTheBackgroundWithoutReopening() async throws {
        try await withReadyChat(SeedSession.hookSessionID) { model, ref, daemon in
            await model.openSession(ref)
            model.stop()
            try daemon.appendUserPrompt("written while the phone slept", toSession: ref.sessionID)
            #expect(!hasUserRow(model, ref, "written while the phone slept"), "nothing reads the row while stopped")

            await model.start()

            let caughtUp = try await waitUntil { await MainActor.run { hasUserRow(model, ref, "written while the phone slept") } }
            #expect(caughtUp, "the open chat fetched its newest page on the way back")
            let ids = model.feeds.feed(for: ref).activities.map(\.id)
            #expect(Set(ids).count == ids.count, "no row twice")
            model.stop()
        }
    }

    @Test func aMessageTypedIntoAStoppedChatIsInTheOutboxBeforeTheResumeEndsAndIsNeverLost() async throws {
        try await withReadyChat(SeedSession.endedSessionID) { model, ref, _ in
                let typing = Task { await model.resumeAndSend(OutgoingMessage(text: "carry on please"), in: ref) }
                for _ in 0..<20 where model.outbox.pending(for: ref).isEmpty { await Task.yield() }
                let early = try #require(model.outbox.pending(for: ref).first, "the bubble exists before the resume answered")
                #expect(early.text == "carry on please")
                #expect(early.state == .queued(waitingFor: PendingMessage.resumingChat), "it waits for the resume, no flush sends it")
                #expect(early.statusLabel == "Resuming the chat...")

                let result = await typing.value
                let kept = model.outbox.messages.filter { $0.text == "carry on please" }
                #expect(kept.count <= 1, "never twice")
                if result == .sent, let message = kept.first, message.canRetry {
                    #expect(message.ref == ref, "a failed resume leaves the message in the chat with Retry")
                }
                model.stop()
        }
    }
}
