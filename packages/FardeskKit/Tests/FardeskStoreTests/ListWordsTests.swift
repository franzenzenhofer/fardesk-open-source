import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// Round 9: the list's badge colours, its scope, the "not checked yet" word and the swipe wording.
struct ListWordsTests {
    private func session(_ status: String) throws -> SessionSummary { try Fixtures.session(status) }

    @Test func yourTurnIsBlueAndWorkingStaysGreen() {
        #expect(SessionBadge.yourTurn.colourHex == 0x0A60E0)
        #expect(SessionBadge.working.colourHex == 0x297851)
    }

    @Test func theNeedsYouScopeKeepsOnlyChatsThatNeedTheOwner() throws {
        let waiting = try session("waitingPermission")
        let idle = try session("idleResume")
        #expect(ListFilters.filtered([waiting, idle], by: nil, scope: .needsYou) == [waiting])
        #expect(ListFilters.filtered([waiting, idle], by: nil) == [waiting, idle])
    }

    @Test func aMachineTheHubHasNotLookedAtYetSaysNotCheckedYetNotOffline() {
        let endpoint = Fixtures.endpoint("Studio")
        var machine = MachineState(endpoint: endpoint, now: Date())
        machine.apply(hub: HubMachine(name: "Studio", online: false, lastSeen: nil, problem: "not checked yet", reason: .unknown))
        let presentation = MachinePresentation(machine: machine, now: Date())
        #expect(presentation.headerWord == "Not checked yet")
        let reason = OfflineReason(machine: machine, tailscaleIsOnHere: true)
        #expect(reason?.kind == .notChecked)
        #expect(reason?.text.contains("is checking Studio") == true)
    }

    @Test func oneWordEndsAChatEverywhere() {
        #expect(ChatActionWords.endChat == "End chat")
        #expect(ChatActionWords.endChatQuestion.hasPrefix("End this chat?"))
    }
}
