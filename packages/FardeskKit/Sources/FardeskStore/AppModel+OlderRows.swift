import FardeskModels
import Foundation

/// The older pages of a chat's feed.
extension AppModel {
    /// Loads the next older page, when there is one. True when a page arrived; a failure is said in the chat.
    @discardableResult
    public func loadOlder(_ ref: SessionRef) async -> Bool {
        await fetchOlder(ref, origin: .user, notice: .failure(ref))
    }

    /// A load the feed starts by itself (`FeedEarlierLoad`): after `wait`, and once more after a moment when it
    /// failed. The first failure says nothing; only the second one is shown.
    public func loadOlderAhead(_ ref: SessionRef, after wait: TimeInterval) async -> Bool {
        try? await Task.sleep(for: .seconds(wait))
        if await fetchOlder(ref, origin: .background, notice: .none) { return true }
        try? await Task.sleep(for: .seconds(FeedEarlierLoad.retryDelay))
        return await loadOlder(ref)
    }

    private func fetchOlder(_ ref: SessionRef, origin: CallOrigin, notice: CallNotice) async -> Bool {
        let id = ref.sessionID
        guard let cursor = feeds.feed(for: ref).nextBefore else { return false }
        let askedFor = lifetime(of: ref.machineID)
        guard let page = await perform(
            on: ref.machineID, action: "load older activity", origin: origin, notice: notice,
            again: { [weak self] in await self?.loadOlder(ref) },
            { try await $0.activity(sessionID: id, before: cursor, limit: nil) }
        ), lifetime(of: ref.machineID) == askedFor else { return false }
        feeds.prepend(page: page, to: ref)
        return true
    }
}
