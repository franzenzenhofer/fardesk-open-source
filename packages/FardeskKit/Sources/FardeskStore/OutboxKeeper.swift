import Foundation

/// The outbox on this device's disk (#261): every message the computer has not taken yet (waiting, failed, kept on the
/// hub), with its pictures and files, in one folder of the app's own container next to the drafts (`DraftFolder`:
/// `index.json` and `files/<id>`, owner-only, never synced). A killed app, a swipe or a reboot of the phone loses none:
/// the next start reads them back. A message leaves the file once it is in the chat (delivered, held there for an answer)
/// or the owner discarded it; one at one check stays to be watched (#477), one the hub keeps until the hub says what
/// became of it. Written off the main
/// thread by `KeptFilesWriter`, at once on every change (a message changes state a few times, never per keystroke).
@MainActor
public final class OutboxKeeper {
    /// The same budget as the drafts: the pictures and files of waiting messages together.
    public static let byteLimit = DraftStore.byteLimit
    /// The words of a message whose files did not fit within the limit: its text came back, its files did not.
    static let filesNotKept = "Its pictures and files could not be kept while Fardesk was closed. Add them again"

    public let writer: KeptFilesWriter<OutboxIndex>
    private let limit: Int
    private var isLoaded = false
    private var waitsForLoad = false
    private var last: OutboxIndex?
    /// The one read of the saved outbox, started by the first `load`.
    private var loading: Task<Void, Never>?
    /// The latest messages handed over while the saved index was not read yet.
    private var latest: [PendingMessage] = []
    private var latestStarts: [SessionRef: NewChatStart] = [:]
    /// Counts the wipes, so a read that began before one restores nothing (like `DraftStore`).
    private var generation = 0

    /// `onStored`: the messages that are on disk whole now, with their words and every file (#468).
    public init(
        files: (any DraftFiles)?, limit: Int = OutboxKeeper.byteLimit,
        onFailure: @escaping @Sendable (String, any Error) -> Void = { _, _ in },
        onStored: @escaping @Sendable (Set<UUID>) -> Void = { _ in }
    ) {
        writer = KeptFilesWriter(files: files, noun: "outbox", onFailure: onFailure) { index in
            onStored(Set(index.all.filter(\.filesKept).map(\.id)))
        }
        self.limit = limit
    }

    /// The outbox changed: what must be kept goes to disk when it differs from what was written last.
    /// `starts`: the chats of them that their computer has not confirmed (#478).
    func keep(_ messages: [PendingMessage], starts: [SessionRef: NewChatStart] = [:]) {
        latest = messages
        latestStarts = starts
        guard isLoaded else { return waitsForLoad = true }
        let (index, newFiles) = Self.index(of: messages, limit: limit, onDisk: last?.fileSizes ?? [:], starts: starts)
        guard index != last else { return }
        last = index
        writer.save(index, bytes: newFiles)
    }

    /// Hands the messages kept by an earlier run to `restore`, once. Every way to a ready app calls it before anything is
    /// sent (a start, a first pairing, #322); a call while the first one reads waits for it and restores nothing again.
    /// `waitingFor` names what a waiting message waits for (its computer).
    func load(waitingFor: @escaping @MainActor (UUID) -> String, restore: @escaping @MainActor ([PendingMessage]) -> Void) async {
        if let loading { return await loading.value }
        let task = Task { restore(await self.read(waitingFor: waitingFor)) }
        loading = task
        await task.value
    }

    private func read(waitingFor: (UUID) -> String) async -> [PendingMessage] {
        let wipes = generation
        let read = await writer.loadIndex() ?? OutboxIndex()
        let bytes = await writer.read(Array(read.fileIDs))
        // A wipe while the read waited (logout, remote wipe): what was read belongs to the login before it.
        let stored = wipes == generation ? read : OutboxIndex()
        isLoaded = true
        last = stored
        let waiting = stored.records.map { Self.message($0, bytes: bytes, waitingFor: waitingFor($0.machineID)) }
        let watched = stored.watched.map { Self.watchedMessage($0, bytes: bytes) }
        let restored = (waiting + watched).sorted { $0.createdAt < $1.createdAt }
        if waitsForLoad {
            waitsForLoad = false
            keep(restored + latest.filter { message in !restored.contains { $0.id == message.id } }, starts: latestStarts)
        }
        return restored
    }

    /// Logout, remote wipe, factory reset: the kept outbox goes, folder and all, before this returns.
    func removeAll() {
        generation += 1
        last = OutboxIndex()
        latest = []
        writer.wipe()
    }

    // MARK: Pure parts

    /// What `messages` keep on disk, oldest first, and the bytes of the files that are not on disk yet. Past `limit` the
    /// newer messages keep their words but not their files.
    /// `onDisk`: the files already written, with their sizes.
    static func index(
        of messages: [PendingMessage], limit: Int, onDisk: [UUID: Int], starts: [SessionRef: NewChatStart] = [:]
    ) -> (OutboxIndex, [UUID: Data]) {
        var index = OutboxIndex()
        var bytes: [UUID: Data] = [:]
        var total = 0
        for message in messages.sorted(by: { $0.createdAt < $1.createdAt }) where message.isKept {
            let files = filesOf(message, onDisk: onDisk)
            let size = files.reduce(0) { $0 + $1.record.size }
            let fits = files.allSatisfy { $0.record.size >= 0 } && total + size <= limit
            if fits {
                total += size
                for file in files { if let data = file.data { bytes[file.record.id] = data } }
            }
            var kept = message
            // A restored message keeps what it came with until the model has taken it over.
            kept.start = starts[message.ref] ?? message.start
            append(kept, files: fits ? files.map(\.record) : [], filesKept: fits || files.isEmpty, to: &index)
        }
        return (index, bytes)
    }

    private static func append(_ message: PendingMessage, files: [OutboxFileRecord], filesKept: Bool, to index: inout OutboxIndex) {
        if let state = message.keptState {
            var waiting = record(message, state: state, files: files, filesKept: filesKept)
            waiting.start = message.start
            index.records.append(waiting)
        } else {
            var watched = record(message, state: .waiting, files: files, filesKept: filesKept && !message.filesMissing)
            watched.tookItAt = message.computerTookItAt
            watched.computerWatches = message.computerWatches
            index.watched.append(watched)
        }
    }

    /// The files of a message: the ones on disk with their known size, the others read now (size -1: unreadable).
    private static func filesOf(_ message: PendingMessage, onDisk: [UUID: Int]) -> [(record: OutboxFileRecord, data: Data?)] {
        message.message.attachments.enumerated().map { number, attachment in
            let id = fileID(message.id, number)
            let data = onDisk[id] == nil ? try? attachment.bytes() : nil
            let size = onDisk[id] ?? data?.count ?? -1
            return (OutboxFileRecord(id: id, mediaType: attachment.mediaType, filename: attachment.filename, size: size), data)
        }
    }

    /// The id of picture or file `number` of a message: fixed, so a file is written once however often the index is.
    static func fileID(_ message: UUID, _ number: Int) -> UUID {
        var bytes = message.uuid
        bytes.15 ^= UInt8(truncatingIfNeeded: number + 1)
        bytes.14 ^= 0x5A
        return UUID(uuid: bytes)
    }

    private static func record(_ message: PendingMessage, state: KeptMessageState, files: [OutboxFileRecord], filesKept: Bool) -> OutboxRecord {
        OutboxRecord(
            id: message.id, machineID: message.ref.machineID, sessionID: message.ref.sessionID, kind: message.kind,
            createdAt: message.createdAt, knownRows: message.knownRows.sorted(), text: message.message.text, files: files,
            filesKept: filesKept, clientMessageId: message.clientMessageId, state: state, notSentOnAnswer: message.notSentOnAnswer,
            coordinatorAsked: message.coordinatorAsked, attempts: message.attempts
        )
    }

    /// A kept message as the outbox holds it again. A file that is gone (or did not fit) makes it not sent, with its words.
    static func message(_ record: OutboxRecord, bytes: [UUID: Data], waitingFor machine: String) -> PendingMessage {
        let (attachments, complete) = attachments(of: record, bytes: bytes)
        let state: PendingMessage.State = switch record.state {
        case _ where !complete: .failed(filesNotKept)
        case .waiting: .queued(waitingFor: machine)
        case .failed(let reason): .failed(reason)
        case .keptOnHub(let hub): .keptOnHub(hub)
        }
        var message = pending(record, attachments: attachments, state: state)
        message.filesMissing = !complete
        message.start = record.start
        return message
    }

    /// A message at one check as the outbox holds it again: the computer has it, so it is watched and not sent.
    static func watchedMessage(_ record: OutboxRecord, bytes: [UUID: Data]) -> PendingMessage {
        let (attachments, complete) = attachments(of: record, bytes: bytes)
        var message = pending(record, attachments: attachments, state: .sent)
        message.filesMissing = !complete
        message.computerTookItAt = record.tookItAt
        message.computerWatches = record.computerWatches ?? false
        message.awaitsLook = true
        return message
    }

    /// The files read back, and whether that is all of them; none of them when one is missing.
    private static func attachments(of record: OutboxRecord, bytes: [UUID: Data]) -> ([OutgoingAttachment], Bool) {
        let found = record.files.compactMap { file in
            bytes[file.id].map { OutgoingAttachment(source: .data($0), mediaType: file.mediaType, filename: file.filename) }
        }
        let complete = record.filesKept && found.count == record.files.count
        return (complete ? found : [], complete)
    }

    private static func pending(_ record: OutboxRecord, attachments: [OutgoingAttachment], state: PendingMessage.State) -> PendingMessage {
        PendingMessage(
            id: record.id, ref: SessionRef(machineID: record.machineID, sessionID: record.sessionID),
            message: OutgoingMessage(text: record.text, attachments: attachments), kind: record.kind,
            createdAt: record.createdAt, knownRows: Set(record.knownRows), clientMessageId: record.clientMessageId, state: state,
            notSentOnAnswer: record.notSentOnAnswer, coordinatorAsked: record.coordinatorAsked, attempts: record.attempts
        )
    }
}

extension PendingMessage {
    /// Whether it is written down: to be sent (`keptState`), or at one check and watched (#477).
    var isKept: Bool { keptState != nil || state == .sent }

    /// How a message still to be sent is kept on disk; nil once the computer has it.
    var keptState: KeptMessageState? {
        switch state {
        case .queued, .sending: .waiting
        case .failed(let reason): .failed(reason)
        case .keptOnHub(let hub): .keptOnHub(hub)
        case .sent, .delivered, .held: nil
        }
    }
}

extension Outbox {
    /// The messages that are kept on this device until the computer has them.
    var keptIDs: Set<UUID> { Set(messages.filter(\.isKept).map(\.id)) }

    /// The messages an earlier run kept, before the ones of this run (they were written earlier).
    mutating func restore(_ kept: [PendingMessage]) {
        guard !kept.isEmpty else { return }
        messages = kept.filter { old in !messages.contains { $0.id == old.id } } + messages
    }
}
