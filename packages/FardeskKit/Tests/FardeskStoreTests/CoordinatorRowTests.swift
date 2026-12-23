import FardeskClient
import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// The Coordinator is the first chat of the list (owner, 2026-12-23): one row with the Fardesk icon, there in every state.
@MainActor
struct CoordinatorRowTests {
    private func demo() async throws -> AppModel {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20)))
        await model.start()
        return model
    }

    private func row(_ model: AppModel) throws -> CoordinatorRow { try #require(model.coordinatorRow(look: SessionRowLook(automaticColours: true, pictureStyle: .emoji), now: Date())) }

    @Test("It looks like every chat row: its last answer, the usual badge, the Fardesk icon; and it is in no computer's list")
    func theFirstChat() async throws {
        let model = try await demo()
        defer { model.endDemo() }
        let row = try row(model)
        #expect(row.ref.sessionID == SessionSummary.coordinatorID && row.session != nil)
        #expect(row.value.model.title == "Coordinator" && row.value.picture == .fardesk)
        #expect(row.value.model.badge == .yourTurn && row.value.model.preview.contains("when it is finished"))
        #expect(!model.coordinatorIsEmpty)
        for machine in model.state.machines {
            let listed = machine.rows(by: nil, scope: .all) + machine.rows(by: nil, scope: .needsYou)
            #expect(!listed.contains { $0.isCoordinatorSession }, "\(machine.shownName)")
        }
    }

    @Test("What it remembers is read, one line is deleted, everything is forgotten; then the chat is empty and still there")
    func memory() async throws {
        let model = try await demo()
        defer { model.endDemo() }
        let notes = try #require(await model.coordinatorMemory()).notes
        #expect(notes.count == 3)
        #expect(await model.forgetCoordinatorNote(notes[0].id))
        #expect(await model.coordinatorMemory()?.notes == Array(notes.dropFirst()))
        #expect(await model.forgetCoordinator())
        #expect(await model.coordinatorMemory()?.notes == [])
        #expect(try await waitUntil { await model.coordinatorIsEmpty })
        #expect(try row(model).value.model.preview == CoordinatorPresentation.emptyRowText)
    }

    @Test("Clear keeps the one chat and its history in view")
    func clearKeepsTheChat() async throws {
        let model = try await demo()
        defer { model.endDemo() }
        let ref = try #require(model.coordinatorRef)
        await model.openSession(ref)
        let before = model.feeds.feed(for: ref).activities.count
        #expect(await model.clear(ref) == ref)
        #expect(try await waitUntil { await model.feeds.feed(for: ref).activities.count > before })
    }

    @Test("A computer from before 4.49 keeps the session it named; a newer one always has the one id")
    func olderAndNewerComputers() async throws {
        try await StoreSandbox.with { sandbox in
            let model = sandbox.hubModel(listing: [HubMachine(name: "Zed", online: true, hub: true)], hub: "Zed")
            defer { model.stop() }
            #expect(model.coordinatorRef == nil && model.coordinatorIsEmpty)
            let waiting = try row(model)
            #expect(waiting.ref.isPendingCoordinator && waiting.session == nil && waiting.value.picture == .fardesk)
            model.setCoordinatorSession("older-session")
            #expect(model.coordinatorRef?.sessionID == "older-session")
        }
    }
}
