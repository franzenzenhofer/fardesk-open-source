import FardeskClient
import FardeskModels
import FardeskStore
import FardeskTestDaemon
import Foundation

/// A REAL hub daemon ("hub-box") and a REAL member ("Studio") that is its stand-in, both on 127.0.0.1, both with the
/// Coordinator. `hub.stopServer()` takes the hub away, `hub.launch()` brings it back in its folders and on its port.
public struct StandInRig: Sendable {
    public static let hubName = "hub-box"
    public static let standInName = "Studio"
    /// Any tailnet address: the member is told the hub's real one with `hubUrl`.
    private static let hubAddress = "100.64.0.1"

    public let hub: TestDaemon
    public let standIn: TestDaemon

    public static func with<Result: Sendable>(
        isolation: isolated (any Actor)? = #isolation,
        _ body: (StandInRig) async throws -> Result
    ) async throws -> Result {
        let (hubPort, standInPort) = (try freePort(), try freePort())
        return try await TestDaemon.with(port: standInPort, configOverrides: member(hubPort: hubPort)) { standIn in
            try await TestDaemon.with(port: hubPort, sessions: [], configOverrides: hub(standInPort: standInPort)) { hub in
                try await body(StandInRig(hub: hub, standIn: standIn))
            }
        }
    }

    /// Who said a row. A stand-in goes on with a last message of the owner that has no answer.
    public enum Speaker: String { case user, assistant }

    /// Puts a row into the Coordinator's chat on the hub, as if it was said before; the hub hands it to the stand-in.
    public func say(_ text: String, as speaker: Speaker = .user) async throws {
        let now = FardeskJSON.format(Date())
        let part: [String: Any] = [
            "rows": [["piece": "piece-before", "activity": ["id": UUID().uuidString, "ts": now, "kind": speaker.rawValue, "text": text]]],
            "memory": [
                "notes": [], "through": NSNull(), "model": NSNull(), "watches": [], "changedAt": now, "gone": [], "forgottenAt": NSNull(),
            ] as [String: Any],
        ]
        var request = URLRequest(url: hub.url.appending(path: "v1/stand-in/chat"))
        request.httpMethod = "POST"
        request.setValue("Bearer \(TestDaemon.token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: part)
        let (data, response) = try await FardeskSessions.http.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw StandInRigError.refused(String(decoding: data, as: UTF8.self)) }
    }

    private static func member(hubPort: Int) -> [String: any Sendable] {
        [
            "name": standInName, "hubAddress": hubAddress, "hubUrl": "http://127.0.0.1:\(hubPort)",
            "coordinator": ["enabled": true], "claudeBinary": RepoPaths.silentClaude.path,
        ]
    }

    private static func hub(standInPort: Int) -> [String: any Sendable] {
        [
            "name": hubName, "hub": ["enabled": true, "probeMs": 200, "standIns": [standInName]] as [String: any Sendable],
            "peers": [["name": standInName, "url": "http://127.0.0.1:\(standInPort)"]], "claudeBinary": RepoPaths.silentClaude.path,
            "coordinator": ["enabled": true, "peerTokens": [standInName: TestDaemon.token]] as [String: any Sendable],
        ]
    }
}

public enum StandInRigError: Error {
    case refused(String)
}

extension StoreSandbox {
    /// An app model paired with the rig's hub by a real link, that has its key for the stand-in.
    @MainActor
    public func pairedModel(for rig: StandInRig, hubFailureGrace: TimeInterval = 0) async throws -> AppModel {
        let model = AppModel(configuration: configuration(hub: rig.hub.link, hubFailureGrace: hubFailureGrace))
        await model.start()
        await model.pair(link: try await PairingLinks.make(for: rig.hub, name: StandInRig.hubName, hub: true))
        let slot = HubIdentity.tokenID(hub: rig.standIn.url)
        try await eventually("a key for the stand-in", timeout: .seconds(20), every: .milliseconds(50)) { try keychainTokens.load(slot) != nil }
        return model
    }
}
