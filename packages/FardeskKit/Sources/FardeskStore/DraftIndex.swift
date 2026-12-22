import Foundation

/// One kept picture or file without its bytes: the bytes are a file of their own next to the index.
public struct DraftFileRecord: Codable, Equatable, Sendable {
    public let id: UUID
    public let kind: DraftAttachment.Kind
    public let name: String
    public let mediaType: String
    public let size: Int
}

/// What the size limit took from a draft (#532): the draft it shortened, and the pictures, files and recordings that
/// draft no longer keeps, in the order it had them.
struct DraftTrim: Equatable, Sendable {
    let key: DraftKey
    let files: [DraftFileRecord]
}

/// One chat's draft in the index: its text, its pictures and files, and when it last changed.
public struct DraftEntry: Codable, Equatable, Sendable {
    public let key: DraftKey
    public var text: String
    public var files: [DraftFileRecord]
    public var updated: Date

    /// What the draft takes on disk: its text and its files.
    public var bytes: Int { text.utf8.count + files.reduce(0) { $0 + $1.size } }

    func holdsTheSame(as other: DraftEntry) -> Bool {
        text == other.text && files == other.files
    }

    /// The same words and files under another key.
    func moved(to key: DraftKey) -> DraftEntry { DraftEntry(key: key, text: text, files: files, updated: updated) }

    init(key: DraftKey, text: String, files: [DraftFileRecord], updated: Date) {
        self.key = key
        self.text = text
        self.files = files
        self.updated = updated
    }

    // Voice recordings (#415) are written under their own key: an older build reads `files` with the kinds it knows
    // and skips `voice`; an older index without `voice` reads as no recordings.
    private enum CodingKeys: String, CodingKey { case key, text, files, voice, updated }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        key = try container.decode(DraftKey.self, forKey: .key)
        text = try container.decode(String.self, forKey: .text)
        let voice = try container.decodeIfPresent([DraftFileRecord].self, forKey: .voice) ?? []
        files = try container.decode([DraftFileRecord].self, forKey: .files) + voice
        updated = try container.decode(Date.self, forKey: .updated)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(key, forKey: .key)
        try container.encode(text, forKey: .text)
        try container.encode(files.filter { $0.kind != .audio }, forKey: .files)
        let voice = files.filter { $0.kind == .audio }
        if !voice.isEmpty { try container.encode(voice, forKey: .voice) }
        try container.encode(updated, forKey: .updated)
    }
}

/// Every kept draft (pure: no disk, no clock). The whole store has a size limit: when it is passed, the oldest drafts
/// go first; a single draft that is too big alone keeps its text and loses its newest pictures and files until it fits.
public struct DraftIndex: Codable, Equatable, Sendable {
    public private(set) var entries: [DraftKey: DraftEntry] = [:]
    /// What the outbox took that the kept outbox on disk may not hold yet, by message (#468). It is no draft: it
    /// becomes one again only when the next start finds no such message.
    public private(set) var handoffs: [UUID: DraftEntry] = [:]
    /// How often the drafts were sorted by age to make room (tests: never below the limit).
    private(set) var ageSorts = 0

    public init() {}

    /// Two indexes are the same when they hold the same drafts, whatever it took to get there.
    public static func == (lhs: DraftIndex, rhs: DraftIndex) -> Bool { lhs.entries == rhs.entries && lhs.handoffs == rhs.handoffs }

    public func entry(_ key: DraftKey) -> DraftEntry? { entries[key] }

    /// Whether a chat has a draft: one lookup (the chat list may show it later).
    public func contains(_ key: DraftKey) -> Bool { entries[key] != nil }

    public var bytes: Int { entries.values.reduce(0) { $0 + $1.bytes } }

    /// The ids of every picture and file a draft holds: exactly the files that belong on disk.
    public var fileIDs: Set<UUID> { Set((Array(entries.values) + handoffs.values).flatMap { $0.files.map(\.id) }) }

    mutating func put(_ entry: DraftEntry) { entries[entry.key] = entry }

    mutating func handOff(_ message: UUID, _ entry: DraftEntry) { handoffs[message] = entry }

    /// The handoff of `message` goes: the message is safe elsewhere. False when there was none.
    mutating func settle(_ message: UUID) -> Bool { handoffs.removeValue(forKey: message) != nil }

    mutating func remove(_ key: DraftKey) { entries[key] = nil }

    mutating func removeAll(where drop: (DraftKey) -> Bool) {
        entries = entries.filter { !drop($0.key) }
        handoffs = handoffs.filter { !drop($0.value.key) }
    }

    /// The draft goes along to another key (a new chat the computer gave another id); one already there is replaced.
    /// The copies of messages the outbox took go along too. False when there was nothing to move.
    @discardableResult
    mutating func move(_ from: DraftKey, to: DraftKey) -> Bool {
        guard from != to else { return false }
        let copies = handoffs.filter { $0.value.key == from }
        for (message, entry) in copies { handoffs[message] = entry.moved(to: to) }
        guard let entry = entries.removeValue(forKey: from) else { return !copies.isEmpty }
        entries[to] = entry.moved(to: to)
        return true
    }

    /// Keeps the whole index at most `limit` bytes: the oldest drafts are dropped first, and the last one left is
    /// shortened (newest files first, the text always stays) when it alone is too big. Reports the draft it shortened
    /// and what that one lost, so the composer can name it (#532); nil when nothing was left out.
    @discardableResult
    mutating func trim(limit: Int) -> DraftTrim? {
        guard bytes > limit else { return nil }
        ageSorts += 1
        var oldestFirst = entries.values.sorted { $0.updated < $1.updated }
        var total = bytes
        while total > limit, oldestFirst.count > 1 {
            let dropped = oldestFirst.removeFirst()
            total -= dropped.bytes
            entries[dropped.key] = nil
        }
        guard total > limit, var last = oldestFirst.first else { return nil }
        var dropped: [DraftFileRecord] = []
        while last.bytes > limit, !last.files.isEmpty { dropped.append(last.files.removeLast()) }
        entries[last.key] = last
        guard !dropped.isEmpty else { return nil }
        return DraftTrim(key: last.key, files: Array(dropped.reversed()))
    }

    // The index is saved as a list: a dictionary with keys that are not strings would be written as a flat array.
    // `handoffs` is a key of its own: a build before them reads `drafts` and skips it.
    private enum CodingKeys: String, CodingKey { case drafts, handoffs }

    private struct Handoff: Codable {
        let message: UUID
        let draft: DraftEntry
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let list = try container.decode([DraftEntry].self, forKey: .drafts)
        entries = Dictionary(list.map { ($0.key, $0) }, uniquingKeysWith: { $0.updated >= $1.updated ? $0 : $1 })
        let taken = try container.decodeIfPresent([Handoff].self, forKey: .handoffs) ?? []
        handoffs = Dictionary(taken.map { ($0.message, $0.draft) }, uniquingKeysWith: { first, _ in first })
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(entries.values.sorted { $0.updated < $1.updated }, forKey: .drafts)
        let taken = handoffs.sorted { $0.value.updated < $1.value.updated }.map { Handoff(message: $0.key, draft: $0.value) }
        if !taken.isEmpty { try container.encode(taken, forKey: .handoffs) }
    }
}
