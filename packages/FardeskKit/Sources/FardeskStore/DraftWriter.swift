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
/// file that was not written. Without `files` (a model without a folder) it keeps nothing and reads nothing.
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

    /// Returns when every queued write is on disk. It blocks the caller: tests and the move to the background use it.
    public func flush() {
        queue.sync { writePending() }
    }

    /// Drops what is pending, then deletes every kept file and the index, on the writer queue: no write can come after it.
    func wipe() {
        queue.sync {
            state.withLock { $0 = State(writes: $0.writes) }
            do { try files?.removeAll() } catch { onFailure("clear the \(noun)", error) }
        }
    }

    /// The saved index; an index that cannot be read is none (it is reported, and the next write replaces it).
    func loadIndex() async -> Index? {
        await onQueue {
            guard let files = self.files else { return nil }
            do {
                guard let data = try files.readIndex() else { return nil }
                return try FardeskJSON.makeDecoder().decode(Index.self, from: data)
            } catch {
                self.onFailure("read the \(self.noun)", error)
                return nil
            }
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
        guard let files, let pending = state.withLock({ state in defer { state.pending = nil }; return state.pending }) else { return }
        var stored = state.withLock { $0.stored } ?? files.storedIDs()
        do {
            let wanted = pending.index.fileIDs
            for id in wanted.subtracting(stored) {
                guard let data = pending.bytes[id] else { continue }
                try files.write(data, for: id)
                stored.insert(id)
            }
            try files.writeIndex(try FardeskJSON.makeEncoder().encode(pending.index))
            for id in stored.subtracting(wanted) {
                try files.remove(id)
                stored.remove(id)
            }
            state.withLock {
                $0.stored = stored
                $0.writes += 1
            }
        } catch {
            // Looked at again next time: what is on disk after a failure is not known.
            state.withLock { $0.stored = nil }
            onFailure("keep the \(noun)", error)
        }
    }
}
