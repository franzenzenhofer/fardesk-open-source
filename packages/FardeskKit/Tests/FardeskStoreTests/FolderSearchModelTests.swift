import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The finder asks the chosen computer through the model (#214); the demo's Studio lists its folders, its Build server
/// is an older daemon without "folder-browse".
@MainActor
struct FolderSearchModelTests {
    private func machineID(_ model: AppModel, _ name: String) throws -> UUID {
        try #require(model.state.machines.first { $0.endpoint.name == name }).id
    }

    @Test func aComputerWithFolderBrowseIsAskedAndAnOlderOneKeepsTheRecentFolders() async throws {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20)))
        defer { model.endDemo() }
        await model.start()
        let studio = try machineID(model, "Studio")
        #expect(model.browsesFolders(on: studio))
        #expect(!model.browsesFolders(on: try machineID(model, "Build server")))
        #expect(!model.browsesFolders(on: UUID()))
        let found = try #require(await model.searchFolders("recipe", limit: 8, on: studio))
        #expect(found.folders.map(\.path) == ["/Users/dev/code/recipe-box"])
        let inside = try #require(await model.searchFolders("~/code/recipe-box/", limit: 8, on: studio))
        #expect(inside.folders.map(\.path) == ["/Users/dev/code/recipe-box/api", "/Users/dev/code/recipe-box/web"])
        let start = try #require(await model.recentFolders(on: studio)).folders
        #expect(start.filter { $0.group == .place }.map(\.path) == ["/Users/dev", "/Users/dev/code"])
        #expect(await model.searchFolders("x", limit: 8, on: UUID()) == nil, "no such computer: no answer, no alert")
        #expect(model.lastError == nil)
    }
}
