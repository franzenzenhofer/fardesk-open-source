import Foundation

/// One picture or file of a kept message without its bytes: the bytes are a file of their own next to the index.
struct OutboxFileRecord: Codable, Equatable, Sendable {
    let id: UUID
    let mediaType: String
    let filename: String
    let size: Int
}

/// How a kept message stood when it was written down. A message the computer has (sent, delivered, held for an answer
/// there) is no longer kept: it is safe on the computer.
enum KeptMessageState: Codable, Equatable, Sendable {
    /// Not taken by the computer yet (also one that was going out: its client message id makes a second copy one).
    case waiting
    case failed(String)
    /// The hub keeps it (#261); the hub's list says what became of it.
    case keptOnHub(String)
}

/// One message of the outbox as it is kept on this device's disk (#261).
struct OutboxRecord: Codable, Equatable, Sendable {
    let id: UUID
    let machineID: UUID
    let sessionID: String
    let kind: PendingMessage.Kind
    let createdAt: Date
    let knownRows: [String]
    let text: String
    let files: [OutboxFileRecord]
    /// False when its pictures and files did not fit within the size limit: it comes back as not sent, with its words.
    let filesKept: Bool
    let clientMessageId: String
    let state: KeptMessageState
    let notSentOnAnswer: Bool
    let coordinatorAsked: Bool
    let attempts: Int
    /// Only for a message at one check (`OutboxIndex.watched`): when the computer took it, and whether it watches it.
    var tookItAt: Date?
    var computerWatches: Bool?
    /// Only while the chat of the message is not confirmed by its computer (#478). An older build skips the key.
    var start: NewChatStart?

    var bytes: Int { text.utf8.count + files.reduce(0) { $0 + $1.size } }
}

/// The kept outbox (pure: no disk, no clock), oldest message first.
public struct OutboxIndex: KeptIndex, Equatable {
    var records: [OutboxRecord] = []
    /// The computer has these (one check) and they are only watched, never sent from this file (#477). A key of its own:
    /// a build before it reads `messages` and skips it. Their `state` says nothing.
    var watched: [OutboxRecord] = []

    public init() {}

    init(records: [OutboxRecord], watched: [OutboxRecord] = []) {
        self.records = records
        self.watched = watched
    }

    var all: [OutboxRecord] { records + watched }

    public var fileIDs: Set<UUID> { Set(all.flatMap { $0.files.map(\.id) }) }

    public var isEmpty: Bool { all.isEmpty }

    /// The size of every file the index names.
    var fileSizes: [UUID: Int] {
        Dictionary(all.flatMap { record in record.files.map { ($0.id, $0.size) } }, uniquingKeysWith: { first, _ in first })
    }

    private enum CodingKeys: String, CodingKey { case messages, watched }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        records = try container.decode([OutboxRecord].self, forKey: .messages)
        watched = try container.decodeIfPresent([OutboxRecord].self, forKey: .watched) ?? []
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(records, forKey: .messages)
        if !watched.isEmpty { try container.encode(watched, forKey: .watched) }
    }
}
