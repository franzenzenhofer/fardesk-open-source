import CryptoKit
import FardeskModels
import Foundation
import Synchronization

/// Writes the offline cache off the main thread: machine snapshots, session feeds and the machine list.
/// Writes are coalesced (the newest value per machine / session wins), happen after a short quiet time, and are
/// skipped when the value equals what is already on disk. A serial queue instead of an actor so that
/// `wipe` can stop pending writes synchronously before the cache directory is removed.
public final class CacheWriter: Sendable {
    public static let delay: TimeInterval = 1

    private struct FeedKey: Hashable {
        let machineID: UUID
        let sessionID: String
    }

    /// A feed that waits to be written: the whole file, or rows to add to it.
    private struct PendingFeed {
        var snapshot: FeedSnapshot
        var addsToFile = false
    }

    private struct Book {
        var snapshots: [UUID: MachineSnapshot] = [:]
        var feeds: [FeedKey: PendingFeed] = [:]
        var machines: MachineList?
    }

    /// One file the writer writes.
    private enum Target: Hashable {
        case snapshot(UUID)
        case feed(FeedKey)
        case machines

        func belongs(to machineID: UUID) -> Bool {
            switch self {
            case .snapshot(let id): id == machineID
            case .feed(let key): key.machineID == machineID
            case .machines: false
            }
        }
    }

    /// How often a chat's file was asked to be removed, and how often that is done.
    private struct Removal {
        var asked = 0
        var done = 0
    }

    private struct State {
        var removals: [FeedKey: Removal] = [:]
        var pending = Book()
        /// A digest of the bytes last written to each file: enough to skip an unchanged write without keeping a second
        /// copy of every feed in memory. Only the writer queue reads and changes it.
        var written: [Target: SHA256.Digest] = [:]
        var scheduled = false
        var writes = 0
    }

    private let cache: OfflineCache
    private let machinesFile: MachineListFile
    private let mirror: MachineListMirror?
    private let delay: TimeInterval
    private let feedLimit: Int
    private let onFailure: @Sendable (String, any Error) -> Void
    let queue = DispatchQueue(label: "fardesk.cache-writer", qos: .utility)
    private let state = Mutex(State())

    public init(
        cache: OfflineCache,
        machinesFile: MachineListFile,
        mirror: MachineListMirror? = nil,
        delay: TimeInterval = CacheWriter.delay,
        feedLimit: Int = OfflineCache.feedByteLimit,
        onFailure: @escaping @Sendable (String, any Error) -> Void = { _, _ in }
    ) {
        self.cache = cache
        self.machinesFile = machinesFile
        self.mirror = mirror
        self.delay = delay
        self.feedLimit = feedLimit
        self.onFailure = onFailure
    }

    /// How many files were really written (tests: unchanged values must not count).
    public var writes: Int { state.withLock { $0.writes } }

    public func save(_ snapshot: MachineSnapshot) {
        enqueue { $0.snapshots[snapshot.machineID] = snapshot }
    }

    public func saveFeed(_ feed: FeedSnapshot, machineID: UUID, sessionID: String) {
        let key = FeedKey(machineID: machineID, sessionID: sessionID)
        enqueue { $0.feeds[key] = PendingFeed(snapshot: feed) }
    }

    /// Rows of a chat whose history is not in memory (#460): they join what the file or a waiting write holds.
    func addRows(_ rows: FeedSnapshot, machineID: UUID, sessionID: String) {
        let key = FeedKey(machineID: machineID, sessionID: sessionID)
        enqueue { book in
            guard var waiting = book.feeds[key] else {
                book.feeds[key] = PendingFeed(snapshot: rows, addsToFile: true)
                return
            }
            waiting.snapshot = waiting.snapshot.adding(rows.activities)
            book.feeds[key] = waiting
        }
    }

    public func saveMachines(_ list: MachineList) {
        enqueue { $0.machines = list }
    }

    /// Writes the machine list (the file and its Keychain copy) now and returns when it is on disk, or throws. For the
    /// rare steps whose list a start right after must find: a pairing, a forgotten machine (#398). A list queued before
    /// is older and is dropped; the digest says what is on disk, so the writer does not write an older list over it.
    public func saveMachinesNow(_ list: MachineList) throws {
        try queue.sync {
            let data = try OfflineCache.encoded(list)
            do {
                try writeMachines(list)
            } catch {
                // The file may hold this list while its Keychain copy failed: the next queued list is written whatever
                // the digest of the last good write says.
                state.withLock { $0.written[.machines] = nil }
                throw error
            }
            state.withLock { state in
                state.pending.machines = nil
                state.written[.machines] = SHA256.hash(data: data)
                state.writes += 1
            }
        }
    }

    /// Writes everything pending now and returns when it is on disk. It blocks the caller, so never on the main
    /// thread while the user waits: tests and a termination that must have the files use it.
    public func flush() {
        queue.sync { writePending() }
    }

    /// Queues the write of everything pending on the writer queue and returns at once (the app goes to the background).
    public func flushInBackground() {
        queue.async { self.writePending() }
    }

    /// Drops everything pending, then runs `work` (the wipe) on the writer queue: no write can come after it.
    public func wipe(_ work: () throws -> Void) rethrows {
        try queue.sync {
            state.withLock { $0 = State() }
            try work()
        }
    }

    /// Forget-machine: drops what is pending for the machine, then deletes its files on the writer queue, so no queued
    /// write brings them back.
    public func forget(machineID: UUID) throws {
        try queue.sync {
            state.withLock { state in
                state.pending.snapshots[machineID] = nil
                state.pending.feeds = state.pending.feeds.filter { $0.key.machineID != machineID }
                state.written = state.written.filter { !$0.key.belongs(to: machineID) }
            }
            try cache.removeMachine(machineID)
        }
    }

    /// Reload chat: drops a pending write of the session's rows at once and deletes its file on the writer queue, after
    /// what that queue is writing now. The caller suspends meanwhile, its thread is free. The writer then knows the file
    /// is gone, so the same rows saved again are written again.
    public func removeFeed(
        machineID: UUID, sessionID: String, isolation: isolated (any Actor)? = #isolation
    ) async throws {
        let key = FeedKey(machineID: machineID, sessionID: sessionID)
        state.withLock { state in
            state.pending.feeds[key] = nil
            state.removals[key, default: Removal()].asked += 1
        }
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, any Error>) in
            queue.async { continuation.resume(with: Result { try self.deleteFeed(key) }) }
        }
    }

    /// Changes with every removal of the chat's file and is nil while one waits: rows read from the file count only when
    /// the stamp is the same before and after the read.
    func feedStamp(machineID: UUID, sessionID: String) -> Int? {
        let key = FeedKey(machineID: machineID, sessionID: sessionID)
        let removal = state.withLock { $0.removals[key] ?? Removal() }
        return removal.asked == removal.done ? removal.asked : nil
    }

    private func deleteFeed(_ key: FeedKey) throws {
        defer { state.withLock { $0.removals[key]?.done += 1 } }
        state.withLock { $0.written[.feed(key)] = nil }
        try cache.removeFeed(machineID: key.machineID, sessionID: key.sessionID)
    }

    private func enqueue(_ change: (inout Book) -> Void) {
        let schedule = state.withLock { state -> Bool in
            change(&state.pending)
            guard !state.scheduled else { return false }
            state.scheduled = true
            return true
        }
        guard schedule else { return }
        queue.asyncAfter(deadline: .now() + delay) { self.writePending() }
    }

    private func writePending() {
        let book = state.withLock { state -> Book in
            state.scheduled = false
            let taken = state.pending
            state.pending = Book()
            return taken
        }
        for snapshot in book.snapshots.values {
            attempt("cache the chats", .snapshot(snapshot.machineID), snapshot) { try cache.write($0, snapshotOf: snapshot.machineID) }
        }
        for (key, pending) in book.feeds {
            let feed = whole(pending, key)
            attempt("cache the activity", .feed(key), feed) { try cache.write($0, feedOf: key.machineID, sessionID: key.sessionID) }
        }
        if !book.feeds.isEmpty { trimFeeds() }
        if let list = book.machines {
            attempt("save the machine list", .machines, list) { _ in try writeMachines(list) }
        }
    }

    private func whole(_ pending: PendingFeed, _ key: FeedKey) -> FeedSnapshot {
        guard pending.addsToFile, let file = cache.loadFeed(machineID: key.machineID, sessionID: key.sessionID) else {
            return pending.snapshot
        }
        return file.adding(pending.snapshot.activities)
    }

    /// Keeps the cached chats within `feedLimit`. A removed file is no longer what was written last: the same rows saved
    /// again are written again.
    private func trimFeeds() {
        do {
            let removed = try cache.trimFeeds(limit: feedLimit)
            guard !removed.isEmpty else { return }
            state.withLock { state in
                state.written = state.written.filter { target, _ in
                    guard case .feed(let key) = target else { return true }
                    return !removed.contains(cache.feedFile(machineID: key.machineID, sessionID: key.sessionID).path)
                }
            }
        } catch {
            onFailure("trim the cached chats", error)
        }
    }

    private func writeMachines(_ list: MachineList) throws {
        try machinesFile.save(list)
        try mirror?.save(list)
    }

    /// Compares on the writer queue, right before the write, with what the last write left on disk: a value that
    /// arrived while another was being written is compared with that one, so the newest value always ends on disk.
    private func attempt(_ what: String, _ target: Target, _ value: some Encodable, write: (Data) throws -> Void) {
        do {
            let data = try OfflineCache.encoded(value)
            let digest = SHA256.hash(data: data)
            guard state.withLock({ $0.written[target] }) != digest else { return }
            try write(data)
            state.withLock { state in
                state.written[target] = digest
                state.writes += 1
            }
        } catch {
            onFailure(what, error)
        }
    }
}

extension SessionFeed {
    /// The cached rows with newer ones put in.
    init(snapshot: FeedSnapshot, adding rows: [Activity]) {
        self.init(snapshot: snapshot)
        for row in rows { upsert(row) }
    }
}

extension FeedSnapshot {
    fileprivate func adding(_ rows: [Activity]) -> FeedSnapshot {
        SessionFeed(snapshot: self, adding: rows).snapshot()
    }
}
