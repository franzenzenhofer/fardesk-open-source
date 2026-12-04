import FardeskFixtures
import FardeskModels
import Foundation
import Testing

/// Sessions the way the machine sends them, for tests that watch what a list shows.
enum SessionTouch {
    static let base = Date(timeIntervalSince1970: 1_800_000_000)

    /// A session with this id, status and `updatedAt` (`seconds` after `base`); `pinned` gives it a pinned label.
    static func session(
        _ id: String, _ status: String, at seconds: Double, waitingFor: String? = nil, pinned: Bool = false
    ) throws -> SessionSummary {
        let stamp = FardeskJSON.makeEncoderDate(base.addingTimeInterval(seconds))
        var overrides: [String: any Sendable] = ["id": id, "status": status, "updatedAt": stamp]
        if pinned { overrides["label"] = ["name": "Mine", "color": "#8E0443", "pinned": true] as [String: any Sendable] }
        overrides["waitingFor"] = waitingFor ?? NSNull()
        return try Fixtures.session("working", overriding: overrides)
    }

    /// A known session as the machine would send it again a moment later: the same chat `seconds` later, with the
    /// given JSON fields replaced (for example `["summary": "New words"]`).
    static func later(_ session: SessionSummary, by seconds: Double, overriding fields: [String: Any] = [:]) throws -> SessionSummary {
        let encoded = try FardeskJSON.makeEncoder().encode(session)
        var object = try #require(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        object["updatedAt"] = FardeskJSON.makeEncoderDate(session.updatedAt.addingTimeInterval(seconds))
        for (key, value) in fields { object[key] = value }
        return try FardeskJSON.makeDecoder().decode(SessionSummary.self, from: JSONSerialization.data(withJSONObject: object))
    }
}
