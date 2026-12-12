import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// SFO-15: the cached chats on disk stay within a byte limit: the chats not written for the longest time go first.
struct FeedCacheTrimTests {
    private static let start = Date(timeIntervalSince1970: 1_000_000_000)

    /// Writes one feed file of `size` bytes and dates it `minutes` after the start.
    private static func put(_ cache: OfflineCache, _ machineID: UUID, _ sessionID: String, size: Int, minutes: Int) throws {
        try cache.write(Data(repeating: 0x20, count: size), feedOf: machineID, sessionID: sessionID)
        let file = cache.feedFile(machineID: machineID, sessionID: sessionID)
        try FileManager.default.setAttributes([.modificationDate: start.addingTimeInterval(Double(minutes) * 60)], ofItemAtPath: file.path)
    }

    @Test func theOldestFeedsGoUntilTheRestFitsTheLimit() throws {
        let sandbox = try StoreSandbox()
        let machines = [UUID(), UUID()]
        for number in 0..<300 {
            try Self.put(sandbox.cache, machines[number % 2], "s\(number)", size: 1_000, minutes: number)
        }
        try sandbox.cache.trimFeeds(limit: 100_000)
        let left = sandbox.cache.feedFiles()
        #expect(left.reduce(0) { $0 + $1.size } <= 100_000)
        #expect(left.count == 100)
        #expect(sandbox.cache.loadFeedData(machineID: machines[1], sessionID: "s299") != nil, "the newest stays")
        #expect(sandbox.cache.loadFeedData(machineID: machines[0], sessionID: "s0") == nil, "the oldest went")
        #expect(sandbox.cache.loadFeedData(machineID: machines[0], sessionID: "s200") != nil)
        #expect(sandbox.cache.loadFeedData(machineID: machines[1], sessionID: "s199") == nil)
    }

    @Test func aFeedTheTrimTookIsWrittenAgainWhenItIsSavedAgain() throws {
        let sandbox = try StoreSandbox()
        let machineID = UUID()
        let feed = SessionFeed(page: try Fixtures.page(items: try Fixtures.activities(), nextBefore: nil)).snapshot()
        let size = try OfflineCache.encoded(feed).count
        let writer = CacheWriter(cache: sandbox.cache, machinesFile: sandbox.machinesFile, delay: 0, feedLimit: size)
        writer.saveFeed(feed, machineID: machineID, sessionID: "old")
        writer.flush()
        let old = sandbox.cache.feedFile(machineID: machineID, sessionID: "old")
        try FileManager.default.setAttributes([.modificationDate: Self.start], ofItemAtPath: old.path)
        writer.saveFeed(feed, machineID: machineID, sessionID: "new")
        writer.flush()
        #expect(sandbox.cache.loadFeed(machineID: machineID, sessionID: "old") == nil, "only one fits: the older went")
        #expect(sandbox.cache.loadFeed(machineID: machineID, sessionID: "new") != nil)
        writer.saveFeed(feed, machineID: machineID, sessionID: "old")
        writer.flush()
        #expect(sandbox.cache.loadFeed(machineID: machineID, sessionID: "old") != nil, "the same rows are written again")
    }
}

extension OfflineCache {
    /// The bytes of one cached feed file, or nil when there is none.
    fileprivate func loadFeedData(machineID: UUID, sessionID: String) -> Data? {
        try? Data(contentsOf: feedFile(machineID: machineID, sessionID: sessionID))
    }
}
