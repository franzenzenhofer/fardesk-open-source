import FardeskModels
import Foundation

/// Rows written while the phone was away (in the background, or while a stream was down) never come through the
/// stream: the hello carries sessions only. So a chat that is open reads its newest page again, quietly.
extension AppModel {
    /// Back in the foreground: opens the connections again and catches up every open chat.
    func reopenAfterBackground() {
        recordEvent("app", "resume (foreground)")
        connectAll()
        startTelemetryLoop()
        catchUpOpenChats()
    }

    /// Each open chat (of one machine, or of every machine when `machineID` is nil) fetches its newest page without
    /// a spinner and without a notice when that fails: it is a background read.
    func catchUpOpenChats(on machineID: UUID? = nil) {
        for ref in feeds.openedChats where machineID == nil || ref.machineID == machineID {
            requestCatchUp(ref)
        }
    }

    /// One read per chat at a time (#455): two on their way can answer in the wrong order. A trigger that comes while one
    /// runs may mean rows written after it was sent, so one more read follows it, whatever the number of triggers.
    private func requestCatchUp(_ ref: SessionRef) {
        guard catchUpAskedAgain[ref] == nil else { return catchUpAskedAgain[ref] = true }
        catchUpAskedAgain[ref] = false
        Task {
            defer { catchUpAskedAgain[ref] = nil }
            repeat {
                catchUpAskedAgain[ref] = false
                await catchUp(ref)
            } while catchUpAskedAgain[ref] == true && isListed(ref.machineID)
        }
    }

    private func catchUp(_ ref: SessionRef) async {
        let id = ref.sessionID
        let readAt = feedGeneration(ref)
        let askedFor = lifetime(of: ref.machineID)
        let limit = firstPageRows
        guard let page = await perform(
            on: ref.machineID, action: "catch up the chat", origin: .background,
            { try await $0.activity(sessionID: id, before: nil, limit: limit) }
        ) else { return }
        // Forgotten while the read was on its way: its rows would bring the chat back into memory and onto disk (#340).
        guard lifetime(of: ref.machineID) == askedFor else { return }
        refreshFeed(with: page, of: ref, readAt: readAt)
    }
}
