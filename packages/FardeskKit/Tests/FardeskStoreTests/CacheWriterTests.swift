import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Synchronization
import Testing

/// The offline cache writer against a real folder and its real queue (#329): the newest value always ends on disk, and
/// a chat thrown away by Reload chat is written again.
struct CacheWriterTests {
    private func feed(_ marker: String) -> FeedSnapshot { FeedSnapshot(activities: [], nextBefore: marker) }

    @Test func aFeedThatReturnsToTheWrittenValueWhileAnotherIsBeingWrittenEndsOnDisk() throws {
        let sandbox = try StoreSandbox()
        let (machineID, sessionID) = (UUID(), "s1")
        // The machine's snapshot path is a folder, so its write fails. The failure is told on the writer queue after the
        // batch was taken and before the feed of the same batch is written: the moment a new value can arrive.
        let blocked = sandbox.cache.directory.appending(path: "\(machineID.uuidString).json", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: blocked, withIntermediateDirectories: true)
        let arriving = Mutex<CacheWriter?>(nil)
        let online = feed("online")
        let writer = CacheWriter(cache: sandbox.cache, machinesFile: sandbox.machinesFile, delay: 30) { _, _ in
            arriving.withLock { $0.take() }?.saveFeed(online, machineID: machineID, sessionID: sessionID)
        }
        writer.saveFeed(online, machineID: machineID, sessionID: sessionID)
        writer.flush()

        arriving.withLock { $0 = writer }
        writer.save(MachineSnapshot(machineID: machineID, machine: nil, sessions: [], lastSeen: Date(timeIntervalSince1970: 1)))
        writer.saveFeed(feed("offline"), machineID: machineID, sessionID: sessionID)
        writer.flush()
        #expect(arriving.withLock { $0 == nil }, "the online value arrived while the offline one was being written")
        writer.flush()

        #expect(sandbox.cache.loadFeed(machineID: machineID, sessionID: sessionID) == online, "the newest value is on disk")
    }

    @Test func aFeedRemovedThroughTheWriterIsWrittenAgainAndAPendingWriteDoesNotBringItBack() async throws {
        let sandbox = try StoreSandbox()
        let (machineID, sessionID) = (UUID(), "s1")
        let writer = CacheWriter(cache: sandbox.cache, machinesFile: sandbox.machinesFile, delay: 30)
        writer.saveFeed(feed("a"), machineID: machineID, sessionID: sessionID)
        writer.flush()
        writer.saveFeed(feed("b"), machineID: machineID, sessionID: sessionID)
        try await writer.removeFeed(machineID: machineID, sessionID: sessionID)
        writer.flush()
        #expect(sandbox.cache.loadFeed(machineID: machineID, sessionID: sessionID) == nil, "the pending write was dropped")

        writer.saveFeed(feed("a"), machineID: machineID, sessionID: sessionID)
        writer.flush()
        #expect(sandbox.cache.loadFeed(machineID: machineID, sessionID: sessionID) == feed("a"), "the same feed is written again")
    }

    /// #457: a write queued before Reload chat, on a writer that is busy, does not bring the file back.
    @Test func aSaveQueuedBehindABusyWriterDoesNotRecreateARemovedFeed() async throws {
        let sandbox = try StoreSandbox()
        let (machineID, sessionID) = (UUID(), "s1")
        let writer = CacheWriter(cache: sandbox.cache, machinesFile: sandbox.machinesFile, delay: 30)
        let release = holdQueue(writer.queue)
        writer.saveFeed(feed("a"), machineID: machineID, sessionID: sessionID)
        writer.flushInBackground()
        async let removed: Void = writer.removeFeed(machineID: machineID, sessionID: sessionID)
        release()
        try await removed
        writer.flush()
        #expect(sandbox.cache.loadFeed(machineID: machineID, sessionID: sessionID) == nil)
    }

    /// #398: a pairing writes its list at once; a list queued before it is older and must not land on disk after it.
    @Test func aListWrittenNowIsOnDiskAtOnceAndAnOlderQueuedListDoesNotReplaceIt() throws {
        let sandbox = try StoreSandbox()
        let writer = CacheWriter(cache: sandbox.cache, machinesFile: sandbox.machinesFile, delay: 30)
        let older = MachineList(endpoints: [MachineEndpoint(name: "Studio", url: try #require(URL(string: "http://100.64.0.1:7300")))])
        var newer = older
        newer.add(MachineEndpoint(name: "Laptop", url: try #require(URL(string: "http://100.64.0.2:7300"))))
        writer.saveMachines(older)
        try writer.saveMachinesNow(newer)
        #expect(try sandbox.machinesFile.load() == newer, "on disk when it returns")
        writer.flush()
        #expect(try sandbox.machinesFile.load() == newer, "the older queued list was dropped")
        let writes = writer.writes
        writer.saveMachines(newer)
        writer.flush()
        #expect(writer.writes == writes, "the writer knows the list is on disk")
    }
}

/// Reload chat goes through the writer, so the writer knows the file is gone.
@MainActor
struct ReloadChatCacheTests {
    @Test func theSameFeedAfterReloadChatIsCachedAgain() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, ref) = try await sandbox.stoppedModelWithDeadChat()
            let same = FeedSnapshot(activities: [], nextBefore: "page")
            model.cacheWriter.saveFeed(same, machineID: ref.machineID, sessionID: ref.sessionID)
            model.cacheWriter.flush()

            await model.reloadChat(ref)
            #expect(sandbox.cache.loadFeed(machineID: ref.machineID, sessionID: ref.sessionID) == nil, "Reload chat throws the cache away")
            model.cacheWriter.saveFeed(same, machineID: ref.machineID, sessionID: ref.sessionID)
            model.cacheWriter.flush()

            #expect(sandbox.cache.loadFeed(machineID: ref.machineID, sessionID: ref.sessionID) == same, "the newest page is cached again")
        }
    }
}
