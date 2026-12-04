import FardeskClient
import FardeskModels
import Foundation

/// Trouble the demo makes on purpose, for the flow tour (Debug launch arguments only; a shipped demo has none): a send
/// that fails once, and an upload slow enough to see its progress ring and to cancel it (#185).
public struct DemoTrouble: Sendable {
    /// The first send of each message is refused (400): it shows "Not sent", a tap on it sends it again and it goes.
    public var refuseFirstSend: Bool
    /// A file goes up in `uploadSteps` steps over `uploadSeconds`, and Cancel stops it.
    public var slowUploads: Bool
    /// A stored picture takes `pictureSeconds` to arrive: its blur shows that long (#197).
    public var slowPictures: Bool
    /// A stored picture never arrives: its blur stays with the broken-picture symbol (#197).
    public var failPictures: Bool

    public static let uploadSteps = 20
    public static let uploadSeconds = 6.0
    public static let pictureSeconds = 4.0
    public static let refusalSeconds = 1.0
    public static let refusal = "The demo refuses the first send of each message."
    public static let pictureRefusal = "The demo does not hand out stored pictures."

    /// A page of older rows takes `olderRowsSeconds` to arrive, so the flow tour can read the screen and scroll while it
    /// is on its way (round 12 row 2.8).
    public var slowOlderRows = false
    public static let olderRowsSeconds = 6.0

    /// The first start of a new chat fails with words a person can read; Try again starts it (#217).
    public var failFirstStart = false
    /// The Studio lists three agents that start chats (Claude, Codex, Pi): the worst case of the New chat sheet (#216).
    public var manyAgents = false
    /// Told the name of each call the flow tour counts: "new" (a chat is created), "name" (a name is generated).
    public var onCall: (@Sendable (String) -> Void)?

    /// A start answers after this many seconds, like a computer that waits for the agent to register (up to about 20 s).
    public var startSeconds = 0.0
    /// The first this many starts answer like a computer that is not there (a hub says `machine_offline`).
    public var offlineStarts = 0

    public static let startRefusal = "Pi ended while starting (exit code 3) and said nothing."
    public static let offlineStart = "The computer did not answer."
    /// The demo answers like a computer with failure records: the refused start names a record, so the chat offers
    /// "Report to the Coordinator" (round 15 row 3.3).
    public static let startFailureId = "f-0d3e0a5c1b2f4e67"

    public init(refuseFirstSend: Bool = false, slowUploads: Bool = false, slowPictures: Bool = false, failPictures: Bool = false) {
        self.refuseFirstSend = refuseFirstSend
        self.slowUploads = slowUploads
        self.slowPictures = slowPictures
        self.failPictures = failPictures
    }
}

extension DemoWorld {
    /// Refuses a message the first time its client message id is seen, when the demo was asked to.
    func refuseFirstSend(_ clientMessageId: String?) throws {
        guard trouble.refuseFirstSend, let clientMessageId else { return }
        let first = state.withLock { $0.refusedSends.insert(clientMessageId).inserted }
        if first { throw DemoWorld.invalid(DemoTrouble.refusal) }
    }

    /// Refuses the first start of a new chat, when the demo was asked to; it takes a second, as a real one does.
    func failFirstStart() async throws {
        guard trouble.failFirstStart else { return }
        let first = state.withLock { state in
            defer { state.startRefused = true }
            return !state.startRefused
        }
        guard first else { return }
        try await Task.sleep(for: .seconds(DemoTrouble.refusalSeconds))
        throw FardeskAPIError.server(
            status: 400,
            response: ErrorResponse(error: ErrorBody(code: .invalidRequest, message: DemoTrouble.startRefusal, failureId: DemoTrouble.startFailureId)))
    }

    /// Lets a start take its time, or answers it like a computer that is not there, when the demo was asked to.
    func slowOrOfflineStart() async throws {
        let offline = state.withLock { state in
            guard state.offlineStartsDone < trouble.offlineStarts else { return false }
            state.offlineStartsDone += 1
            return true
        }
        if offline {
            throw FardeskAPIError.server(status: 502, response: ErrorResponse(error: ErrorBody(code: .machineOffline, message: DemoTrouble.offlineStart)))
        }
        if trouble.startSeconds > 0 { try await Task.sleep(for: .seconds(trouble.startSeconds)) }
    }

    /// The Studio with three agents and the feature that lists them, when the demo was asked to. The agents are data
    /// (`Resources/Demo/many-agents.json`), as they are for the app: no source names one. The first of them gets the
    /// computer's own homes.
    func withAgents(_ machine: Machine, key: String) throws -> Machine {
        guard trouble.manyAgents, key == "studio" else { return machine }
        guard var agents = try JSONSerialization.jsonObject(with: DemoFixture.resource("many-agents", "json")) as? [[String: Any]], !agents.isEmpty else {
            throw DemoError.fixtureInvalid("many-agents.json is not a list of agents")
        }
        agents[0]["homes"] = machine.homes
        let features = machine.features + [MachineFeature.agentCapabilities.rawValue]
        return try DemoJSON.patched(machine, ["agents": agents, "features": features])
    }

    /// Holds back or refuses a stored picture, when the demo was asked to; a refusal also takes a second, as a real
    /// one does, so a tap that tries again can be seen.
    func pictureTrouble() async throws {
        if trouble.failPictures {
            try await Task.sleep(for: .seconds(DemoTrouble.refusalSeconds))
            throw DemoWorld.notFound(DemoTrouble.pictureRefusal)
        }
        if trouble.slowPictures { try await Task.sleep(for: .seconds(DemoTrouble.pictureSeconds)) }
    }

    /// Holds back a page of older rows, when the demo was asked to.
    func olderRowsTrouble() async throws {
        if trouble.slowOlderRows { try await Task.sleep(for: .seconds(DemoTrouble.olderRowsSeconds)) }
    }

    /// Lets an upload take its time in steps, telling `progress` each step; a cancel ends it at the next step.
    func slowUpload(bytes: Int, progress: @Sendable (Int64) -> Void) async throws {
        guard trouble.slowUploads else { return progress(Int64(bytes)) }
        let steps = DemoTrouble.uploadSteps
        for step in 1...steps {
            try await Task.sleep(for: .seconds(DemoTrouble.uploadSeconds / Double(steps)))
            progress(Int64(bytes) * Int64(step) / Int64(steps))
        }
    }
}
