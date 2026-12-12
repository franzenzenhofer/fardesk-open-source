import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// Reads a screen shows the answer of: a machine that does not answer must not look like a machine that has nothing to
/// show (#407). The machine here is at an address nobody answers, so every call fails.
@MainActor
struct UnansweredReadsTests {
    @Test func hiddenChatsOfAMachineThatDoesNotAnswerAreUnknownNotEmpty() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, endpoints) = try await sandbox.startedModelWithDeadMachines(["Studio"])
            let hidden = await model.hiddenSessions(on: endpoints[0].id)
            #expect(hidden == nil, "Settings must not say \"No hidden chats.\" for a machine it could not ask")
            model.stop()
        }
    }

    @Test func aScreenThatCouldNotBeReadClearsTheDialogTheCardShowed() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, endpoints) = try await sandbox.startedModelWithDeadMachines(["Studio"])
            let machine = try Fixtures.decode(Machine.self, "Machine", "macosWithClaude", overriding: ["features": ["screen-dialogs"]])
            model.apply(.hello(machine: machine, sessions: []), from: endpoints[0].id)
            let read = await model.screenDialog(SessionRef(machineID: endpoints[0].id, sessionID: "sess_2c84be"))
            #expect(read?.shown == false, "the old dialog and its choices leave the card")
            #expect(read?.reason?.isEmpty == false, "the card says why it shows no dialog")
            model.stop()
        }
    }
}
