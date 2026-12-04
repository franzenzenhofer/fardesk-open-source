import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// Opening a chat: the cached rows and the newest page come together, and a chat already in memory skips the disk.
@MainActor
struct OpenSessionTests {
    private func online(_ model: AppModel, _ endpoint: MachineEndpoint) async throws {
        let up = try await waitUntil { await MainActor.run { (try? model.state.machine(id: endpoint.id))?.isOnline == true } }
        #expect(up, "machine never came online")
    }

    /// A started model on the test daemon and the seeded chat with edits on it.
    private static func modelWithEditsChat(_ daemon: TestDaemon, _ sandbox: StoreSandbox) async throws -> (AppModel, SessionRef) {
        let (model, endpoint) = try await readyModel(daemon, sandbox)
        return (model, SessionRef(machineID: endpoint.id, sessionID: SeedSession.editsSessionID))
    }

    @Test func aSecondOpenOfTheSameChatDoesNoCacheRead() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, ref) = try await Self.modelWithEditsChat(daemon, sandbox)
                await model.openSession(ref)
                #expect(model.feedCacheReads == 1, "the first open reads the disk once")
                let shown = model.feeds.feed(for: ref).activities.map(\.id)
                #expect(!shown.isEmpty)
                await model.openSession(ref)
                await model.openSession(ref)
                #expect(model.feedCacheReads == 1, "the chat is in memory: no more disk reads")
                #expect(model.feeds.feed(for: ref).activities.map(\.id) == shown)
                model.stop()
            }
        }
    }

    @Test func aNewLaunchShowsTheCachedRowsAndTheFreshPageTogetherWithOneDiskRead() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (first, endpoint) = try await readyModel(daemon, sandbox)
                let ref = SessionRef(machineID: endpoint.id, sessionID: SeedSession.editsSessionID)
                await first.openSession(ref)
                let expected = first.feeds.feed(for: ref).activities.map(\.id)
                first.stop()
                first.cacheWriter.flush()
                let second = AppModel(configuration: sandbox.configuration())
                await second.start()
                try await online(second, endpoint)
                await second.openSession(ref)
                #expect(second.feedCacheReads == 1)
                #expect(second.feeds.feed(for: ref).activities.map(\.id) == expected, "cached rows and the page make one feed")
                #expect(second.stepLogs[ref]?.steps.isEmpty ?? true, "a cache hit shows no loading step")
                second.stop()
            }
        }
    }
}
