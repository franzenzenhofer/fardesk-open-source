import FardeskModels
import Foundation
import Synchronization

/// An index of things kept on disk next to their files (the drafts, the outbox): it names exactly the files that belong
/// on disk.
public protocol KeptIndex: Codable, Sendable {
    var fileIDs: Set<UUID> { get }
}

extension DraftIndex: KeptIndex {}

/// The composer drafts' writer.
public typealias DraftWriter = KeptFilesWriter<DraftIndex>

/// Writes an index and its files off the main thread, on one serial queue (like `CacheWriter`, so a wipe can stop
/// pending writes synchronously before the folder goes). Saves are coalesced: the newest index wins. Each write puts the
/// new files down first, then the index, then removes the files the index no longer names, so an index never names a
/// file that was not written; a file whose bytes it does not have stops the write. Without `files` (a model without a
/// folder) it keeps nothing and reads nothing.
public final class KeptFilesWriter<Index: KeptIndex>: Sendable {
    private struct Pending {
        var index: Index
        var bytes: [UUID: Data]
    }

    private struct State {
        var pending: Pending?
        /// The files known to be on disk; nil until the folder was looked at.
        var stored: Set<UUID>?
        var writes = 0
        /// An index that could not be read stays where it is: nothing is written over it, nothing cleaned up.
        var frozen = false
        /// The last write failed: the next tries are not reported again until one works.
        var failing = false
        /// Holds that are not released yet (`hold`): no write goes while there is one.
        var holds = 0
        /// Counts the wipes: a hold from before one ended with it.
        var wipes = 0
    }

    /// A file the index names is neither on disk nor among the bytes handed over: the index is not written.
    struct FileMissing: LocalizedError {
        let id: UUID
        var errorDescription: String? { "kept file \(id.uuidString) is neither on disk nor in memory" }
    }

    private let files: (any DraftFiles)?
    /// What is kept, in the words of a failure report ("drafts", "outbox").
    private let noun: String
    private let onFailure: @Sendable (String, any Error) -> Void
    private let queue: DispatchQueue
    private let state = Mutex(State())

    public init(files: (any DraftFiles)?, noun: String, onFailure: @escaping @Sendable (String, any Error) -> Void = { _, _ in }) {
        self.files = files
        self.noun = noun
        self.onFailure = onFailure
        queue = DispatchQueue(label: "fardesk.\(noun)-writer", qos: .utility)
    }

    /// How many indexes were written (tests: a coalesced save writes once).
    public var writes: Int { state.withLock { $0.writes } }

    /// Queues `index` for writing; `bytes` holds the files it names that may not be on disk yet. A save that replaces one
    /// not written yet keeps that one's bytes: the caller sent each file's bytes once (the next index says the file is on
    /// disk), so dropping them with the replaced save would leave an index that names a file never written.
    func save(_ index: Index, bytes: [UUID: Data]) {
        guard files != nil else { return }
        state.withLock {
            let unwritten = $0.pending?.bytes ?? [:]
            $0.pending = Pending(index: index, bytes: unwritten.merging(bytes) { _, newer in newer })
        }
        queue.async { self.writePending() }
    }

    /// Runs `then` on the writer queue once every save queued before this call was written (or its failure reported),
    /// without blocking the caller: the drafts wait with a sent draft until its message is down (CXA-7).
    func whenWritten(_ then: @escaping @Sendable () -> Void) {
        queue.async {
            self.writePending()
            then()
        }
    }

    /// Holds every write, the queued ones too, until `release` gets what this returns: a sent draft stays on disk until
    /// its message is in the kept outbox (CXA-7).
    func hold() -> Int {
        state.withLock { state in
            state.holds += 1
            return state.wipes
        }
    }

    /// Ends a hold from `hold`; when it was the last, what it held is written now. A hold from before a wipe ended with it.
    func release(_ hold: Int) {
        let resume = state.withLock { state -> Bool in
            guard state.wipes == hold, state.holds > 0 else { return false }
            state.holds -= 1
            return state.holds == 0 && state.pending != nil
        }
        if resume { queue.async { self.writePending() } }
    }

    /// Returns when every queued write is on disk. It blocks the caller: tests and the move to the background use it.
    public func flush() {
        queue.sync { writePending() }
    }

    /// Drops what is pending, then deletes every kept file and the index, on the writer queue: no write can come after it.
    func wipe() {
        queue.sync {
            state.withLock { $0 = State(writes: $0.writes, wipes: $0.wipes + 1) }
            do { try files?.removeAll() } catch { onFailure("clear the \(noun)", error) }
        }
    }

    /// The saved index. One that cannot be read is reported and set aside with its files (#321): read as none, the next
    /// write would clean up every file it names. When even that fails, nothing is written over it in this run.
    func loadIndex() async -> Index? {
        await onQueue {
            guard let files = self.files else { return nil }
            do {
                guard let data = try files.readIndex() else { return nil }
                return try FardeskJSON.makeDecoder().decode(Index.self, from: data)
            } catch {
                self.onFailure("read the \(self.noun)", error)
                self.setAside(files)
                return nil
            }
        }
    }

    private func setAside(_ files: any DraftFiles) {
        do {
            try files.setAside()
        } catch {
            state.withLock { $0.frozen = true }
            onFailure("set aside the unreadable \(noun)", error)
        }
    }

    /// The bytes of the kept files with these ids; a file that is not there is left out.
    func read(_ ids: [UUID]) async -> [UUID: Data] {
        await onQueue {
            var found: [UUID: Data] = [:]
            for id in ids { found[id] = self.files?.read(id) }
            return found
        }
    }

    private func onQueue<Value: Sendable>(_ work: @escaping @Sendable () -> Value) async -> Value {
        await withCheckedContinuation { continuation in
            queue.async { continuation.resume(returning: work()) }
        }
    }

    private func writePending() {
        guard let files, let pending = state.withLock({ state in
            // A held write stays pending: `release` writes it.
            let blocked = state.frozen || state.holds > 0
            defer { if !blocked { state.pending = nil } }
            return blocked ? nil : state.pending
        }) else { return }
        do {
            let stored = try write(pending, to: files, stored: state.withLock { $0.stored } ?? files.storedIDs())
            state.withLock {
                $0.stored = stored
                $0.writes += 1
                $0.failing = false
            }
        } catch {
            if !keepAfterFailure(pending) { onFailure("keep the \(noun)", error) }
        }
    }

    /// The new files, then the index, then the removal of the files it no longer names; the result is what is on disk.
    private func write(_ pending: Pending, to files: any DraftFiles, stored: Set<UUID>) throws -> Set<UUID> {
        var stored = stored
        let wanted = pending.index.fileIDs
        for id in wanted.subtracting(stored) {
            guard let data = pending.bytes[id] else { throw FileMissing(id: id) }
            try files.write(data, for: id)
            stored.insert(id)
        }
        try files.writeIndex(try FardeskJSON.makeEncoder().encode(pending.index))
        for id in stored.subtracting(wanted) {
            try files.remove(id)
            stored.remove(id)
        }
        return stored
    }

    /// A failed write keeps what it had to write: the caller hands each file's bytes over once (#321), so they stay until
    /// a write puts them down, and the next save or flush tries again. A newer save keeps its index and its own bytes.
    /// The result: whether this failure streak was reported already.
    private func keepAfterFailure(_ pending: Pending) -> Bool {
        // A named parameter: Xcode's Swift 6.2 refuses `$0` inside the `defer` of a closure.
        state.withLock { writer in
            // Looked at again next time: what is on disk after a failure is not known.
            writer.stored = nil
            let newer = writer.pending
            writer.pending = Pending(index: newer?.index ?? pending.index, bytes: pending.bytes.merging(newer?.bytes ?? [:]) { _, new in new })
            defer { writer.failing = true }
            return writer.failing
        }
    }
}
