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
        try await send(APIRequest(method: .get, segments: ["v1", "sessions"], query: [URLQueryItem(name: "scope", value: "all")]))
    }

    public func activity(sessionID: String, before: String? = nil, limit: Int? = nil) async throws -> ActivityPage {
        let query = [("before", before), ("limit", limit.map(String.init))]
            .compactMap { name, value in value.map { URLQueryItem(name: name, value: $0) } }
        return try await send(APIRequest(method: .get, segments: ["v1", "sessions", sessionID, "activity"], query: query))
    }

    public func detail(sessionID: String, activityID: String) async throws -> ActivityDetail {
        try await send(
            APIRequest(method: .get, segments: ["v1", "sessions", sessionID, "activity", activityID, "detail"])
        )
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
        let items = [URLQueryItem(name: "q", value: query)] + (limit.map { [URLQueryItem(name: "limit", value: String($0))] } ?? [])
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
}
