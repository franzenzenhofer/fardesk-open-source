import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// M31: a machine the hub no longer lists is gone: its stream is closed and everything held for it leaves.
@MainActor
struct HubListShrinkTests {
    @Test func aMachineThatLeftTheHubListLosesItsStreamItsEntriesItsMessagesAndItsCachedChats() async throws {
        try await StoreSandbox.with { sandbox in
            let model = sandbox.hubModel(
                listing: [HubMachine(name: "Aaa", online: true), HubMachine(name: "Zed", online: true, hub: true)], hub: "Zed"
            )
            let leaving = HubIdentity.machineID(name: "Aaa")
            let staying = HubIdentity.machineID(name: "Zed")
            let stream = Task<Void, Never> { _ = try? await Task.sleep(for: .seconds(60)) }
            model.streams[leaving] = stream
            try sandbox.cache.saveFeed(FeedSnapshot(activities: [], nextBefore: nil), machineID: leaving, sessionID: "s1")
            model.outbox.add(OutgoingMessage(text: "for the leaver"), to: SessionRef(machineID: leaving, sessionID: "s1"), kind: .reply, at: Date())

            model.applyHub(HubState(hub: "Zed", checkedAt: Date(), machines: [HubMachine(name: "Zed", online: true, hub: true)]))

            #expect(stream.isCancelled && model.streams[leaving] == nil, "no stream reconnects forever for a machine nobody lists")
            #expect(model.state.machines.map(\.id) == [staying] && model.machines.endpoints.map(\.id) == [staying])
            #expect(model.outbox.messages.isEmpty)
            #expect(sandbox.cache.loadFeed(machineID: leaving, sessionID: "s1") == nil)
            model.stop()
        }
    }
}
