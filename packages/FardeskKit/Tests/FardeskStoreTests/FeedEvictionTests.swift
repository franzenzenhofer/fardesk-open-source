import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// Chats opened long ago leave memory and come back from the disk cache like after a launch.
@MainActor
struct FeedEvictionTests {
    private static let chatCount = 10
    private static var kept: Int { FeedStore.recentChatLimit + 1 }

    private func refs(on machineID: UUID) -> [SessionRef] {
        (0..<Self.chatCount).map { SessionRef(machineID: machineID, sessionID: "evict-\($0)") }
    }

    private func cacheRows(of refs: [SessionRef], in sandbox: StoreSandbox) throws -> [Activity] {
        let rows = try Fixtures.activities()
        let snapshot = SessionFeed(page: try Fixtures.page(items: rows, nextBefore: nil)).snapshot()
        for ref in refs { try sandbox.cache.saveFeed(snapshot, machineID: ref.machineID, sessionID: ref.sessionID) }
        return rows
    }

    @Test func tenOpenedChatsLeaveAtMostNineInMemoryAndTheFirstComesBackFromTheCache() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint) = try await readyModel(daemon, sandbox)
                let chats = refs(on: endpoint.id)
                let rows = try cacheRows(of: chats, in: sandbox)
                for ref in chats { await model.openSession(ref) }
                #expect(model.feeds.boxCount <= Self.kept, "kept \(model.feeds.boxCount) chats")
                #expect(model.feeds.feed(for: chats[0]).activities.isEmpty, "the oldest chat left memory")
                #expect(!model.feeds.feed(for: chats[Self.chatCount - 1]).activities.isEmpty)
                let readsBefore = model.feedCacheReads
                await model.openSession(chats[0])
                #expect(model.feedCacheReads == readsBefore + 1, "the evicted chat is read from the disk once")
                #expect(model.feeds.feed(for: chats[0]).activities.map(\.id).contains(rows[0].id), "the cached rows are back")
                model.stop()
            }
        }
    }

    @Test func rowsNotYetOnDiskAreWrittenBeforeTheirChatLeavesMemory() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint) = try await readyModel(daemon, sandbox)
                let chats = refs(on: endpoint.id)
                _ = try cacheRows(of: chats, in: sandbox)
                await model.openSession(chats[0])
                let fresh = try Fixtures.userRow("typed just now", id: "unsaved-row", at: Date())
                model.feeds.upsert(fresh, for: chats[0])
                model.scheduleFeedSave(chats[0])
                for ref in chats.dropFirst() { await model.openSession(ref) }
                model.cacheWriter.flush()
                let saved = try #require(sandbox.cache.loadFeed(machineID: endpoint.id, sessionID: chats[0].sessionID))
                #expect(saved.activities.contains { $0.id == "unsaved-row" })
                model.stop()
            }
        }
    }

    @Test func aStoreKeepsTheOpenChatAndTheRecentOnesOnly() {
        let store = FeedStore()
        let machine = UUID()
        let all = (0..<Self.chatCount).map { SessionRef(machineID: machine, sessionID: "s\($0)") }
        for ref in all { store.markOpened(ref) }
        #expect(store.evictionCandidates() == [all[0]])
        store.markOpened(all[0])
        #expect(store.evictionCandidates() == [all[1]], "opening a chat again makes it recent")
    }
}
