import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The Generate button next to a chat's name: offered only by a machine with "generate-name", and on the demo
/// machines it gives the chat a "project: current task" name that the list shows right after.
@MainActor
struct GenerateNameTests {
    private func demoModel() throws -> AppModel { AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20))) }

    @Test func theDemoNamesAChatProjectColonTaskAndTheListShowsIt() async throws {
        try await withDemoChat { model, ref in
            @MainActor func row() -> SessionSummary? { model.state.machines.first { $0.id == ref.machineID }?.sessions.first { $0.id == ref.sessionID } }
            let session = try #require(row())
            #expect(model.canGenerateName(on: ref.machineID))

            let name = try #require(await model.generateName(ref))
            let folder = try #require(session.cwd.split(separator: "/").last.map(String.init))
            #expect(name == "\(folder): \(session.title)")
            #expect(try #require(row()).label.name == name)
        }
    }

    @Test func anUnknownMachineOffersNoButtonAndDoesNotCall() async throws {
        let model = try demoModel()
        defer { model.endDemo() }
        await model.start()
        let unknown = UUID()
        #expect(!model.canGenerateName(on: unknown))
        #expect(await model.generateName(SessionRef(machineID: unknown, sessionID: "nope")) == nil)
    }
}
