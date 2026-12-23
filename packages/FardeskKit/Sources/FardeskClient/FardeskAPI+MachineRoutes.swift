import FardeskModels
import Foundation

/// The routes about the machine itself: telemetry, notifications, Ghostty, its name and hooks; the Coordinator, this
/// device's push registration.
extension FardeskAPI {
    // MARK: Telemetry and Ghostty

    /// Sends error reports; the machine drops the ones it already has (by id).
    public func reportTelemetry(_ reports: [TelemetryReport]) async throws -> TelemetryResult {
        try await post(["v1", "telemetry"], TelemetryBatch(reports: reports))
    }

    /// The reports a machine holds, newest first.
    public func telemetry(since: Date? = nil, limit: Int? = nil, kind: TelemetryKind? = nil) async throws -> TelemetryList {
        let sinceText = since.map(FardeskJSON.format)
        let query = URLQueryItem.list([("since", sinceText), ("limit", limit.map(String.init)), ("kind", kind?.rawValue)])
        return try await send(APIRequest(method: .get, segments: ["v1", "telemetry"], query: query))
    }

    /// Whether this machine's pushes are paused, and until when.
    public func notifications() async throws -> NotificationState {
        try await send(APIRequest(method: .get, segments: ["v1", "notifications"]))
    }

    /// Pauses every push of this machine for `minutes`; 0 resumes at once.
    public func pauseNotifications(minutes: Int) async throws -> NotificationState {
        try await post(["v1", "notifications", "pause"], NotificationPauseRequest(minutes: minutes))
    }

    /// Asks macOS (once) whether the daemon may drive Ghostty and answers what it found.
    public func probeGhostty() async throws -> GhosttyProbeResult {
        try await post(["v1", "machine", "ghostty", "probe"])
    }

    /// Gives the machine a display name (feature `machineDisplayName`); nil or an empty name goes back to the configured name.
    /// Through a hub this reaches the addressed machine; the hub refuses a name another machine has (`conflict`).
    public func renameMachine(name: String?) async throws -> Machine {
        try await post(["v1", "machine", "name"], MachineNameRequest(name: name))
    }

    /// Installs the hooks the machine's Claude homes miss and answers the health afterwards.
    public func repairHooks() async throws -> MachineHealth {
        try await post(["v1", "machine", "hooks", "repair"])
    }

    // MARK: Coordinator

    public func coordinatorState() async throws -> CoordinatorState {
        try await send(APIRequest(method: .get, segments: ["v1", "coordinator"]))
    }

    /// Sends a prompt to the coordinator session, starting it when none runs. The result holds its id.
    /// `clientMessageId`: the outbox id, the same on a resend, so a prompt whose answer was lost runs once (#325).
    public func askCoordinator(prompt: String, clientMessageId: String?) async throws -> ActionResult {
        try await post(["v1", "coordinator"], CoordinatorRequest(prompt: prompt, clientMessageId: clientMessageId))
    }

    public func coordinatorMemory() async throws -> CoordinatorMemory {
        try await send(APIRequest(method: .get, segments: Self.coordinatorMemoryRoute))
    }

    public func forgetCoordinatorNote(id: String) async throws {
        let _: OkResult = try await send(APIRequest(method: .delete, segments: Self.coordinatorMemoryRoute + [id]))
    }

    public func forgetCoordinator() async throws {
        let _: OkResult = try await send(APIRequest(method: .delete, segments: Self.coordinatorMemoryRoute))
    }

    private static let coordinatorMemoryRoute = ["v1", "coordinator", "memory"]

    public func registerDevice(_ request: DeviceRequest) async throws {
        try await postOK(["v1", "devices"], request)
    }

    /// Hands the machine this phone's relay registration and key (feature `pushRelay`; the machine must be in relay mode).
    public func registerPushRelay(_ request: PushRelayRequest) async throws {
        try await postOK(["v1", "push", "relay"], request)
    }

    /// Ends that registration on the machine, which unregisters it at the relay.
    public func forgetPushRelay(relayId: String) async throws {
        let _: OkResult = try await send(APIRequest(method: .delete, segments: ["v1", "push", "relay", relayId]))
    }
}
