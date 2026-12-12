import FardeskModels
import Foundation

/// One method per route of the daemon's HTTP API (docs/DAEMON.md): the reading routes here, the others in
/// `FardeskAPI+SessionActions.swift`, `FardeskAPI+MachineRoutes.swift` and `FardeskAPI+AuthRoutes.swift`.
extension FardeskAPI {
    // MARK: Reading

    public func machine() async throws -> Machine {
        try await send(APIRequest(method: .get, segments: ["v1", "machine"]))
    }

    public func sessions() async throws -> [SessionSummary] {
        try await send(APIRequest(method: .get, segments: ["v1", "sessions"]))
    }

    /// Every session the machine knows, also old stopped and quiet ones (`scope=all`; the plain list only has what goes on).
    public func allSessions() async throws -> [SessionSummary] {
        try await send(APIRequest(method: .get, segments: ["v1", "sessions"], query: URLQueryItem.list([("scope", "all")])))
    }

    public func activity(sessionID: String, before: String? = nil, limit: Int? = nil) async throws -> ActivityPage {
        let query = URLQueryItem.list([("before", before), ("limit", limit.map(String.init))])
        return try await send(APIRequest(method: .get, segments: Self.sessionPath(sessionID, "activity"), query: query))
    }

    public func detail(sessionID: String, activityID: String) async throws -> ActivityDetail {
        try await send(APIRequest(method: .get, segments: Self.sessionPath(sessionID, "activity", activityID, "detail")))
    }

    /// The hub's view of every machine (`GET /v1/hub`); only a hub answers it.
    public func hub() async throws -> HubState {
        try await send(APIRequest(method: .get, segments: ["v1", "hub"]))
    }

    /// What became of the messages this device asked the hub to keep (`GET /v1/hub/messages`, feature `hub-message-queue`).
    public func hubMessages() async throws -> HubMessageList {
        try await send(APIRequest(method: .get, segments: ["v1", "hub", "messages"]))
    }

    public func recentFolders() async throws -> RecentFolders {
        try await send(APIRequest(method: .get, segments: ["v1", "folders", "recent"]))
    }

    /// The folders whose names hold every word of `query`; with feature `folder-browse` a query that starts with "/" or
    /// "~" lists the folders inside its last complete part. `limit` 1 to 30, the daemon's default when nil.
    public func searchFolders(query: String, limit: Int?) async throws -> FolderSearch {
        let items = URLQueryItem.list([("q", query), ("limit", limit.map(String.init))])
        return try await send(APIRequest(method: .get, segments: ["v1", "folders", "search"], query: items))
    }

    // MARK: Core

    func post<Response: Decodable>(_ segments: [String], timeout: TimeInterval? = nil) async throws -> Response {
        try await send(APIRequest(method: .post, segments: segments, timeout: timeout))
    }

    func post<Response: Decodable, Body: Encodable>(
        _ segments: [String],
        _ body: Body,
        timeout: TimeInterval? = nil
    ) async throws -> Response {
        try await send(APIRequest(method: .post, segments: segments, body: json(body), timeout: timeout))
    }

    /// A POST whose answer is `{"ok": true}`: the answer is still read, so a malformed one throws, then dropped.
    func postOK(_ segments: [String]) async throws {
        let _: OkResult = try await post(segments)
    }

    func postOK<Body: Encodable>(_ segments: [String], _ body: Body) async throws {
        let _: OkResult = try await post(segments, body)
    }

    /// The path of a route of one session: `/v1/sessions/<id>/<rest>`.
    static func sessionPath(_ sessionID: String, _ rest: String...) -> [String] {
        ["v1", "sessions", sessionID] + rest
    }
}

extension URLQueryItem {
    /// The query items of the pairs that have a value; a pair without one is left out of the URL.
    static func list(_ pairs: [(name: String, value: String?)]) -> [URLQueryItem] {
        pairs.compactMap { pair in pair.value.map { URLQueryItem(name: pair.name, value: $0) } }
    }
}
