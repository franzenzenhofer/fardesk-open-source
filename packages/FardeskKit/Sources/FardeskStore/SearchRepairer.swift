import FardeskModels
import Foundation

/// The app's own search index owner (#557): set by the app on the model so the repair engine can rebuild and check it.
/// The app owns the index (AppServices creates the SearchFeed), not the model, so the repairer is injected.
public struct SearchRepairer: Sendable {
    /// Open the index again and sync it with the chats on the phone, like `SearchFeed.retry()` (#534).
    /// Returns true when the index is open and synced.
    public var rebuild: @MainActor () async -> Bool
    /// What the index says right now: open and synced, or the one blocker.
    public var check: @MainActor () -> RepairVerdict

    public init(
        rebuild: @escaping @MainActor () async -> Bool,
        check: @escaping @MainActor () -> RepairVerdict
    ) {
        self.rebuild = rebuild
        self.check = check
    }
}