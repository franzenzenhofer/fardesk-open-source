import FardeskDemo
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// A started demo model, with its actions allowed, and one of its chats that is idle and takes a message: the start of
/// every test that taps something on a demo chat.
@MainActor
func idleDemoChat(_ trouble: DemoTrouble = DemoTrouble()) async throws -> (AppModel, SessionRef) {
    let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20), trouble: trouble))
    await model.start()
    model.demoActionsAllowed = true
    let idle: (SessionSummary) -> Bool = { $0.status == .idle && $0.can(.message) }
    let machine = try #require(model.state.machines.first { $0.sessions.contains(where: idle) })
    let session = try #require(machine.sessions.first(where: idle))
    return (model, SessionRef(machineID: machine.id, sessionID: session.id))
}
