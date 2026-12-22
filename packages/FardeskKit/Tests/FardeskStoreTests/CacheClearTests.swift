import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// #469: clearing the cached chats removes what the computers can send again, never a report the owner was promised.
@MainActor
struct CacheClearTests {
    /// A sandbox with one kept report, one snapshot and one cached chat of a computer that does not answer.
    private func withKeptReport(_ body: (StoreSandbox, AppModel, UUID) async throws -> Void) async throws {
        try await StoreSandbox.with { sandbox in
            let studio = try sandbox.addBox(port: 9, name: "Studio")
            var reports = FailureReports()
            reports.keep(
                FailureContext(
                    failureId: "f-1", machineID: studio.id, machineName: "Studio", action: "create the chat", reason: "no",
                    surface: .newChat, chatID: nil),
                tappedAt: Date(timeIntervalSince1970: 1_800_000_000))
            try sandbox.cache.saveFailureReports(reports)
            try sandbox.cache.saveFeed(FeedSnapshot(activities: [], nextBefore: nil), machineID: studio.id, sessionID: "s1")
            try sandbox.cache.save(MachineSnapshot(machineID: studio.id, machine: nil, sessions: [], lastSeen: nil))
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            defer { model.stop() }
            try await body(sandbox, model, studio.id)
        }
    }

    @Test func clearingTheCachedChatsKeepsTheKeptReport() async throws {
        try await withKeptReport { sandbox, model, studio in
            model.clearCachedChats()
            #expect(sandbox.cache.loadFeed(machineID: studio, sessionID: "s1") == nil)
            #expect(sandbox.cache.load(machineID: studio) == nil)
            #expect(sandbox.cache.loadFailureReports().kept.map(\.failure.failureId) == ["f-1"])
        }
    }

    @Test func aResetClearsTheKeptReport() async throws {
        try await withKeptReport { sandbox, model, _ in
            let settings = SavedSettings(defaults: try #require(UserDefaults(suiteName: "fardesk.tests.cache")), domain: "fardesk.tests.cache")
            await model.resetFardesk(apnsToken: nil, settings: settings)
            #expect(sandbox.cache.loadFailureReports().kept.isEmpty)
        }
    }
}
