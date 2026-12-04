import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// #224: a chat this app just created opened on "Chat not found". The chat screen says that exactly when the chat has
/// no summary (`sessionOrBrowsed` nil); a new chat's only summary is the placeholder `createChat` keeps in `browsed`,
/// and the read of "Older chats" replaced every browsed summary of the machine, the placeholder too.
@MainActor
struct NewChatSummaryKeptTests {
    private static let request = NewSessionRequest(cwd: "/Users/dev/smear-studio", prompt: nil, worktree: false, model: nil)

    @Test("A read of the machine's chats that does not list the new chat yet keeps its summary")
    func olderChatsReadKeepsTheNewChat() async throws {
        try await StoreSandbox.with { sandbox in
            let model = sandbox.hubModel(listing: [HubMachine(name: "Studio", online: true, hub: true)], hub: "Studio")
            let machineID = HubIdentity.machineID(name: "Studio")
            let fresh = SessionRef(machineID: machineID, sessionID: "fresh")
            model.browsed[fresh] = SessionSummary.newChat(id: fresh.sessionID, request: Self.request, at: Date())
            model.newChats[fresh] = .creating
            let browsedBefore = SessionRef(machineID: machineID, sessionID: "browsed-before")
            model.browsed[browsedBefore] = SessionSummary.newChat(id: browsedBefore.sessionID, request: Self.request, at: Date())
            let older = try Fixtures.session("endedWhileWorking", overriding: ["id": "older"])

            // The read started before the chat existed: it does not list it.
            model.rememberBrowsed([older], on: machineID)

            #expect(model.sessionOrBrowsed(fresh)?.id == "fresh", "the new chat keeps its summary, its screen never says Chat not found")
            #expect(model.sessionOrBrowsed(browsedBefore) == nil, "a chat this app did not create follows the read, as before")
            #expect(model.sessionOrBrowsed(SessionRef(machineID: machineID, sessionID: "older"))?.status == .ended)

            // The next read lists it: the machine's summary replaces the placeholder.
            let listed = try Fixtures.session("idleAuto", overriding: ["id": "fresh"])
            model.rememberBrowsed([listed], on: machineID)
            #expect(model.sessionOrBrowsed(fresh) == listed)
            model.stop()
        }
    }
}
