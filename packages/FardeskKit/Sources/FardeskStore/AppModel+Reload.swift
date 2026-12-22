import Foundation

/// "Reload chat" (Actions > More): when a chat looks stuck (an old bubble that never turns into a row, a card for
/// something already answered), it throws away everything this device holds for that chat and shows the machine's
/// newest page, so what is on screen is exactly what the machine has. It never touches the session itself. A bubble of a
/// message the computer took stays until the fresh page shows it as a row (`reconcileOutbox` after the page): one the page
/// does not show is not lost from view, and the watchdog (`SentWatchdog`) fails it when it never came (#446).
extension AppModel {
    public func reloadChat(_ ref: SessionRef) async {
        dirtyFeeds.remove(ref)
        feeds.clear(ref)
        stepLogs[ref] = nil
        let step = beginStep(ref, "Reloading the chat from \(machineName(ref.machineID))...")
        let askedFor = lifetime(of: ref.machineID)
        await removeCachedFeed(ref)
        guard lifetime(of: ref.machineID) == askedFor else { return }
        let id = ref.sessionID
        let readAt = feedGeneration(ref)
        let limit = firstPageRows
        let again: @MainActor () async -> Void = { [weak self] in await self?.reloadChat(ref) }
        let answer = await perform(
            on: ref.machineID, action: "reload the chat", notice: .failure(ref), again: again,
            { try await $0.activity(sessionID: id, before: nil, limit: limit) }
        )
        guard lifetime(of: ref.machineID) == askedFor else { return }
        guard let page = answer else {
            let reason = "the machine did not answer"
            let failure = failureContext(failureId: nil, machineID: ref.machineID, action: "reload the chat", surface: .step, chat: ref, reason: reason, retry: again)
            failStep(ref, step, reason: reason, failure: failure)
            return
        }
        finishStep(ref, step, as: "Reloaded \(page.items.count) rows")
        refreshFeed(with: page, of: ref, readAt: readAt, as: .open)
    }

    private func removeCachedFeed(_ ref: SessionRef) async {
        do {
            try await cacheWriter.removeFeed(machineID: ref.machineID, sessionID: ref.sessionID)
        } catch {
            raise("Fardesk: could not delete the cached chat: \(ErrorText.detail(error))", area: "reload the chat", error: error)
        }
    }
}
