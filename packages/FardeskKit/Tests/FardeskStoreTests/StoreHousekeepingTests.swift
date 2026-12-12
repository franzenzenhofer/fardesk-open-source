import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

private final class LiveActivityLog: @unchecked Sendable {
    private let lock = NSLock()
    private var commands: [LiveActivityCommand] = []
    func note(_ command: LiveActivityCommand) { lock.withLock { commands.append(command) } }
    /// True when the newest command ended every activity (logout).
    var lastEndedAll: Bool? { lock.withLock { commands.last.map { $0 == .endAll } } }
}

/// L25 (temp file, cache removal, dedupe map) and H4 (the widget and Live Activity when nobody is logged in).
struct StoreHousekeepingTests {
    @Test func aFailedWriteLeavesNoTemporaryFileBehind() throws {
        let sandbox = try StoreSandbox()
        let target = sandbox.root.appending(path: "taken")
        try FileManager.default.createDirectory(at: target, withIntermediateDirectories: true)
        #expect(throws: AtomicFileError.self) { try AtomicFile.write(Data("x".utf8), to: target) }
        let leftovers = try FileManager.default.contentsOfDirectory(atPath: sandbox.root.path).filter { $0.hasSuffix(".tmp") }
        #expect(leftovers.isEmpty, "the half-written sibling is removed when the rename fails")
    }

    /// A write cut off by a kill leaves its temporary sibling (#330): the next write into that folder removes an old one
    /// and leaves a fresh one, which may belong to a write that runs right now.
    @Test func anOldTemporaryFileLeftByAKilledWriteIsGoneAfterTheNextWrite() throws {
        let folder = try StoreSandbox().root.appending(path: "files", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let old = folder.appending(path: ".picture.\(UUID().uuidString).tmp")
        let fresh = folder.appending(path: ".picture.\(UUID().uuidString).tmp")
        try Data("half".utf8).write(to: old)
        try Data("half".utf8).write(to: fresh)
        try FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSinceNow: -3_600)], ofItemAtPath: old.path)

        try AtomicFile.write(Data("x".utf8), to: folder.appending(path: "index.json"))

        #expect(!FileManager.default.fileExists(atPath: old.path), "the leftover of a killed write is gone")
        #expect(FileManager.default.fileExists(atPath: fresh.path), "a fresh one may be a write in progress")
    }

    @Test func removingAMachineFromTheCacheKeepsTheOthers() throws {
        let cache = try StoreSandbox().cache
        let gone = UUID()
        let kept = UUID()
        let feed = FeedSnapshot(activities: [], nextBefore: nil)
        try cache.saveFeed(feed, machineID: gone, sessionID: "a")
        try cache.saveFeed(feed, machineID: gone, sessionID: "b")
        try cache.saveFeed(feed, machineID: kept, sessionID: "a")
        try cache.removeMachine(gone)
        #expect(cache.loadFeed(machineID: gone, sessionID: "a") == nil && cache.loadFeed(machineID: gone, sessionID: "b") == nil)
        #expect(cache.loadFeed(machineID: kept, sessionID: "a") != nil)
        try cache.removeMachine(gone)
    }

    @Test func theRepeatCheckForgetsPairsOlderThanItsWindow() {
        let queue = TelemetryQueue(file: nil)
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        for index in 0..<TelemetryQueue.capacity {
            queue.enqueue(TelemetryReport(at: start, message: "error \(index)", area: "feed", appVersion: "1", build: "2", platform: "test"))
        }
        #expect(queue.rememberedKeys == TelemetryQueue.capacity)
        let later = start.addingTimeInterval(TelemetryQueue.repeatWindow * 10)
        queue.enqueue(TelemetryReport(at: later, message: "another", area: "feed", appVersion: "1", build: "2", platform: "test"))
        #expect(queue.rememberedKeys == 1, "only the pair inside the window is remembered")
    }

    @Test func whenNobodyIsLoggedInTheWidgetIsEmptyAndTheLiveActivityEnds() async throws {
        let sandbox = try StoreSandbox()
        let store = WaitingSnapshotStore(directory: sandbox.root)
        let log = LiveActivityLog()
        let writer = ExtensionWriter(store: store, delay: .milliseconds(50), onLiveActivity: { log.note($0) })
        var state = AppState(endpoints: [Fixtures.endpoint("Studio")])
        try state.apply(try Fixtures.event("helloWithSessions"), from: state.machines[0].id)
        await writer.submit(state)
        await writer.flush()
        #expect(store.read()?.count == state.needsYouCount && state.needsYouCount > 0)

        await writer.submitLoggedOut()

        #expect(store.read()?.count == 0 && store.read()?.titles.isEmpty == true)
        #expect(log.lastEndedAll == true)
    }
}
