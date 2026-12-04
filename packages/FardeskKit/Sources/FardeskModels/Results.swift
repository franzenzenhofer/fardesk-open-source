import Foundation

public struct ActionResult: Codable, Sendable, Hashable {
    public let sessionId: String
    /// What went differently than asked, in plain words (daemon 4.11.3+), e.g. a chat started without its terminal tab.
    public var notice: String?
}

/// `{ "ok": true }`. Decoding `ok: false` fails.
public struct OkResult: Codable, Sendable, Hashable {
    private enum CodingKeys: String, CodingKey {
        case ok
    }

    public init(from decoder: any Decoder) throws {
        let ok = try decoder.container(keyedBy: CodingKeys.self).decode(Bool.self, forKey: .ok)
        guard ok else {
            throw DecodingError.dataCorrupted(
                .init(codingPath: decoder.codingPath, debugDescription: "OkResult.ok must be true")
            )
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(true, forKey: .ok)
    }
}

/// The answer to a message: `queued` is true when a busy session has not read it yet and will after its current turn.
/// `heldOnHub` (feature `hub-message-queue`, #261): the computer is away and the hub keeps the message until it is back
/// (the hub answered 202); `GET /v1/hub/messages` tells what became of it. Only a hub this app asked to keep it says so.
public struct MessageResult: Codable, Sendable, Hashable {
    private enum CodingKeys: String, CodingKey {
        case ok, queued, heldOnHub
    }

    /// Absent on the wire when the message was delivered at once.
    public let queued: Bool?
    public let heldOnHub: HubHeldMessage?

    public var isQueued: Bool { queued ?? false }

    public init(queued: Bool?, heldOnHub: HubHeldMessage? = nil) {
        self.queued = queued
        self.heldOnHub = heldOnHub
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        guard try container.decode(Bool.self, forKey: .ok) else {
            throw DecodingError.dataCorrupted(
                .init(codingPath: decoder.codingPath, debugDescription: "MessageResult.ok must be true")
            )
        }
        queued = try container.decodeIfPresent(Bool.self, forKey: .queued)
        heldOnHub = try container.decodeIfPresent(HubHeldMessage.self, forKey: .heldOnHub)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(true, forKey: .ok)
        try container.encodeIfPresent(queued, forKey: .queued)
        try container.encodeIfPresent(heldOnHub, forKey: .heldOnHub)
    }
}

public struct ErrorBody: Codable, Sendable, Hashable {
    public let code: ErrorCode
    public let message: String
    /// Feature "failure-records": the failure record the computer wrote for this failure; nil from an older daemon or
    /// when it wrote none. Read tolerantly: a value this build cannot read is nil, never a failed decode.
    public let failureId: String?
    /// Only on a hub's `machine_offline`: when the computer last answered the hub. Nil when it has not since the hub started,
    /// from an older hub, or when this build cannot read the value. The app shows it in the phone's own time zone.
    public let lastAnswered: Date?

    public init(code: ErrorCode, message: String, failureId: String? = nil, lastAnswered: Date? = nil) {
        self.code = code
        self.message = message
        self.failureId = failureId
        self.lastAnswered = lastAnswered
    }

    private enum CodingKeys: String, CodingKey { case code, message, failureId, lastAnswered }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        code = try container.decode(ErrorCode.self, forKey: .code)
        message = try container.decode(String.self, forKey: .message)
        // Only the daemon's own form of a record id is taken ("f-" and 16 hex characters): the id goes into a text a
        // model reads (the report to the Coordinator), so a computer must not be able to put other words there.
        let id = container.tolerant(String.self, forKey: .failureId)
        failureId = id.flatMap { $0.wholeMatch(of: /f-[0-9a-f]{16}/) != nil ? $0 : nil }
        lastAnswered = container.tolerant(Date.self, forKey: .lastAnswered)
    }
}

public struct ErrorResponse: Codable, Sendable, Hashable {
    public let error: ErrorBody

    public init(error: ErrorBody) {
        self.error = error
    }
}

/// A stopped chat the user removed from the list (Settings, Hidden chats): enough to recognise it and bring it back.
public struct HiddenSession: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let title: String
    public let cwd: String
    public let updatedAt: Date

    public init(id: String, title: String, cwd: String, updatedAt: Date) {
        self.id = id
        self.title = title
        self.cwd = cwd
        self.updatedAt = updatedAt
    }
}

/// `GET /v1/sessions/hidden`.
public struct HiddenSessionList: Codable, Sendable, Hashable {
    public let sessions: [HiddenSession]
}
