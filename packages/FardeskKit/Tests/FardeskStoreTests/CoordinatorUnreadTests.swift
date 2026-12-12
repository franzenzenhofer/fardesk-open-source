import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// Round 9: the Coordinator row and toolbar icon carry the chat badge while an answer waits unseen; the list's
/// scope, the "not checked yet" word and the swipe wording.
struct CoordinatorUnreadTests {
    private func session(_ status: String) throws -> SessionSummary { try Fixtures.session(status) }

    @Test func aNeverOpenedCoordinatorWithAnAnswerShowsTheYourTurnBadge() throws {
        #expect(CoordinatorUnread.badge(session: try session("idleResume"), seenAt: nil) == .yourTurn)
        #expect(CoordinatorUnread.badge(session: try session("waitingPermission"), seenAt: nil) == .needsYou)
    }

    @Test func theBadgeIsGoneOnceTheNewestAnswerWasSeenAndReturnsForANewerOne() throws {
        let idle = try session("idleResume")
        #expect(CoordinatorUnread.badge(session: idle, seenAt: idle.updatedAt) == nil)
        #expect(CoordinatorUnread.badge(session: idle, seenAt: idle.updatedAt.addingTimeInterval(60)) == nil)
        #expect(CoordinatorUnread.badge(session: idle, seenAt: idle.updatedAt.addingTimeInterval(-1)) == .yourTurn)
    }

    @Test func aWorkingOrMissingCoordinatorShowsNoBadge() throws {
        #expect(CoordinatorUnread.badge(session: try session("working"), seenAt: nil) == nil)
        #expect(CoordinatorUnread.badge(session: nil, seenAt: nil) == nil)
    }

    @Test func theSeenTimeSurvivesARestart() throws {
        let sandbox = try StoreSandbox()
        let seen = Date(timeIntervalSince1970: 1_234_567)
        #expect(sandbox.cache.loadCoordinatorSeen() == nil)
        try sandbox.cache.saveCoordinatorSeen(seen)
        #expect(sandbox.cache.loadCoordinatorSeen() == seen)
    }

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
