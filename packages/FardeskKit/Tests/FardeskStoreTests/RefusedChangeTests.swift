import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #341: a refused row change undoes only what it changed, and only while the row still shows it; a change made since
/// (another call, another device) stays on screen.
@MainActor
struct RefusedChangeTests {
    /// A machine with one working chat that takes every label change at once.
    private static func machine() throws -> LateAnswerServer {
        let list = Data("[".utf8) + (try Fixtures.data("SessionSummary", "working")) + Data("]".utf8)
        return try LateAnswerServer.machine(sessions: list) { request in
            request.path.hasSuffix("/label") ? LateAnswerServer.json(#"{"ok":true}"#) : nil
        }
    }

    @Test func aSlowRenameThatIsRefusedAfterAColourChangeKeepsTheColour() async throws {
        let server = try Self.machine()
        defer { server.stop() }
        try await server.start()
        try await StoreSandbox.with { sandbox in
            let endpoint = try sandbox.addBox(port: server.port, name: "Studio")
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            let ref = SessionRef(machineID: endpoint.id, sessionID: try Fixtures.session("working").id)
            model.apply(.hello(machine: try Fixtures.machine(), sessions: [try Fixtures.session("working")]), from: endpoint.id)
            let before = try #require(model.session(ref)).label
            let colour = try #require(LabelPalette.quick.first { $0.color != before.color }?.color)
            server.hold(
                { $0.path.hasSuffix("/label") && String(decoding: $0.body, as: UTF8.self).contains("\"name\"") },
                answering: LateAnswerServer.json(#"{"error":{"code":"conflict","message":"refused"}}"#, status: "409 Conflict")
            )

            let rename = Task { await model.label(.rename("Tax return"), ref) }
            #expect(try await server.waitUntilHeld(), "the rename reached the machine")
            #expect(model.session(ref)?.displayTitle == "Tax return", "the new name shows at once")
            #expect(await model.label(.color(colour), ref), "the colour change is taken")
            server.release()
            #expect(await rename.value == false, "the rename is refused")

            let after = model.session(ref)
            #expect(after?.label.color == colour, "the colour chosen after the rename stays")
            #expect(after?.label.name == before.name, "the refused name is undone")
            model.stop()
        }
    }
}
