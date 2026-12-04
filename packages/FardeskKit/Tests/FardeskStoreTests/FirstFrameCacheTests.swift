import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// What a screen can show in its very first frame: the last answer of the machine, kept in the model.
@MainActor
struct FirstFrameCacheTests {
    @Test func theRecentFoldersAreKeptPerMachineAfterTheFirstAnswer() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint) = try await readyModel(daemon, sandbox)
                #expect(model.cachedRecentFolders(on: endpoint.id) == nil, "nothing before the first answer")
                let answer = try #require(await model.recentFolders(on: endpoint.id))
                #expect(model.cachedRecentFolders(on: endpoint.id) == answer)
                #expect(model.cachedRecentFolders(on: UUID()) == nil)
                model.stop()
            }
        }
    }

    @Test func theOlderChatsOfAMachineAreThereAfterTheFirstReadAndOnlyForThatMachine() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint) = try await readyModel(daemon, sandbox)
                #expect(model.browsedSessions(on: endpoint.id) == nil)
                let all = try #require(await model.allSessions(on: endpoint.id))
                let remembered = try #require(model.browsedSessions(on: endpoint.id))
                #expect(Set(remembered.map(\.id)) == Set(all.map(\.id)))
                #expect(model.browsedSessions(on: UUID()) == nil)
                model.stop()
            }
        }
    }
}
