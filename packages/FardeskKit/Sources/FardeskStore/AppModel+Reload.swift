import Foundation

/// "Reload chat" (Actions > More): when a chat looks stuck (an old bubble that never turns into a row, a card for
/// something already answered), it throws away everything this device holds for that chat and shows the machine's
/// newest page, so what is on screen is exactly what the machine has. It never touches the session itself.
extension AppModel {
    public func reloadChat(_ ref: SessionRef) async {
        dirtyFeeds.remove(ref)
        feeds.clear(ref)
        outbox.dropSent(for: ref)
        stepLogs[ref] = nil
        do {
            try configuration.cache.removeFeed(machineID: ref.machineID, sessionID: ref.sessionID)
        } catch {
            raise("Fardesk: could not delete the cached chat: \(ErrorText.detail(error))", area: "reload the chat", error: error)
        }
        let id = ref.sessionID
        let readAt = feedGeneration(ref)
        let step = beginStep(ref, "Reloading the chat from \(machineName(ref.machineID))...")
        let limit = firstPageRows
        let again: @MainActor () async -> Void = { [weak self] in await self?.reloadChat(ref) }
        guard let page = await perform(
            on: ref.machineID, action: "reload the chat", notice: .failure(ref), again: again,
            { try await $0.activity(sessionID: id, before: nil, limit: limit) }
        ) else {
            let reason = "the machine did not answer"
            let failure = failureContext(failureId: nil, machineID: ref.machineID, action: "reload the chat", surface: .step, chat: ref, reason: reason, retry: again)
            failStep(ref, step, reason: reason, failure: failure)
            return
        }
        finishStep(ref, step, as: "Reloaded \(page.items.count) rows")
        refreshFeed(with: page, of: ref, readAt: readAt, as: .open)
    }
}
