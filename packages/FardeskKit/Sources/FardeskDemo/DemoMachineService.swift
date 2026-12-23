import FardeskClient
import FardeskModels
import Foundation

/// The demo's answer to `FardeskService` for one pretend machine: what the HTTP client would fetch and do on a real one,
/// served from memory.
struct DemoMachineService: FardeskService {
    static let pageLimit = 50

    let world: DemoWorld
    let machineKey: String

    /// The demo never keeps a message for a busy chat.
    func queuedMessageStatus(sessionID: String, clientMessageId: String) async throws -> QueuedMessageStatus? { nil }

    // MARK: Reading

    func machine() async throws -> Machine { try world.machineInfo(machineKey) }

    func renameMachine(name: String?) async throws -> Machine { try world.renameMachine(machineKey, to: name) }

    func sessions() async throws -> [SessionSummary] { world.sessions(of: machineKey) }

    func allSessions() async throws -> [SessionSummary] { world.sessions(of: machineKey) }

    func activity(sessionID: String, before: String?, limit: Int?) async throws -> ActivityPage {
        let all = try world.record(sessionID, on: machineKey).activities
        let size = limit ?? Self.pageLimit
        // The daemon answers 400 `invalid_request` for a cursor it does not know and for a limit below 1, not 404.
        guard size >= 1 else { throw DemoWorld.invalid("limit must be a positive integer, got \(size)") }
        var end = all.count
        if let before {
            guard let index = all.firstIndex(where: { $0.id == before }) else { throw DemoWorld.invalid("Unknown activity id \(before)") }
            end = index
            try await world.olderRowsTrouble()
        }
        let start = max(0, end - size)
        let items = Array(all[start..<end])
        let next = start > 0 ? items.first?.id : nil
        return try DemoJSON.decode(from: ["items": try items.map(DemoJSON.dictionary), "nextBefore": DemoJSON.orNull(next)])
    }

    func detail(sessionID: String, activityID: String) async throws -> ActivityDetail {
        guard let detail = try world.record(sessionID, on: machineKey).details[activityID] else {
            throw DemoWorld.notFound("details of \(activityID)")
        }
        return detail
    }

    func recentFolders() async throws -> RecentFolders {
        try DemoJSON.decode(from: ["folders": try world.folders(of: machineKey).map(DemoJSON.dictionary)])
    }

    func searchFolders(query: String, limit: Int?) async throws -> FolderSearch {
        let used = world.folders(of: machineKey).filter { $0.group != .place }.map(\.path)
        return world.folderTree.search(query, limit: limit ?? 10, key: machineKey, used: used)
    }

    func notifications() async throws -> NotificationState {
        NotificationState(pausedUntil: world.pausedUntil(now: world.clock()))
    }

    func pauseNotifications(minutes: Int) async throws -> NotificationState {
        NotificationState(pausedUntil: world.pause(minutes: minutes, now: world.clock()))
    }

    /// The demo's Studio has the Coordinator's chat, with a short talk in it.
    func coordinatorState() async throws -> CoordinatorState {
        let chat = world.sessions(of: machineKey).first { $0.id == SessionSummary.coordinatorID }
        return CoordinatorState(sessionId: chat?.id, status: chat?.status)
    }

    func coordinatorMemory() async throws -> CoordinatorMemory { world.coordinatorMemory }

    func forgetCoordinatorNote(id: String) async throws { world.forgetCoordinatorNotes { $0.id == id } }

    func forgetCoordinator() async throws {
        world.forgetCoordinatorNotes { _ in true }
        try world.change(SessionSummary.coordinatorID, on: machineKey, patch: ["summary": ""], keepingRows: false)
    }

    /// The demo machines pretend nothing: Ghostty control is simply there.
    func probeGhostty() async throws -> GhosttyProbeResult { try DemoJSON.decode(from: ["ghosttyAutomation": "ok"]) }

    func askCoordinator(prompt: String, clientMessageId: String?) async throws -> ActionResult {
        throw FardeskAPIError.server(
            status: 501,
            response: ErrorResponse(error: ErrorBody(code: .unsupported, message: "The coordinator is not part of the demo."))
        )
    }

    // MARK: Chat image

    func setImage(sessionID: String, data: Data, mediaType: String) async throws -> ImageResult {
        throw Self.imageUnsupported
    }

    func clearImage(sessionID: String) async throws { throw Self.imageUnsupported }

    func image(sessionID: String) async throws -> Data { throw DemoWorld.notFound("image of \(sessionID)") }

    private static var imageUnsupported: FardeskAPIError {
        .server(status: 501, response: ErrorResponse(error: ErrorBody(code: .unsupported, message: "Chat images are not part of the demo.")))
    }

    // MARK: Attachments

    func uploadAttachment(
        sessionID: String, data: Data, mediaType: String, filename: String?, progress: @escaping @Sendable (Int64) -> Void
    ) async throws -> AttachmentResult {
        _ = try world.record(sessionID, on: machineKey)
        try await world.slowUpload(bytes: data.count, progress: progress)
        let name = filename ?? "attachment"
        return try DemoJSON.decode(from: [
            "attachmentId": world.newID("demo-attachment"), "path": "/demo/attachments/\(name)", "mediaType": mediaType, "bytes": data.count,
        ])
    }

    func attachment(sessionID: String, path: String) async throws -> Data {
        _ = try world.record(sessionID, on: machineKey)
        guard path.hasSuffix("/\(DemoFixture.imageName).png") else { throw DemoWorld.notFound("attachment \(path)") }
        try await world.pictureTrouble()
        return try DemoFixture.resource(DemoFixture.imageName, "png")
    }
}
