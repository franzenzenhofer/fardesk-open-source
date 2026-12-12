import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// R13 (#425): a command for one chat never changes or ends the Live Activity of another chat.
struct LiveActivityRoutingTests {
    private static let machine = UUID()
    private static let chatA = SessionRef(machineID: machine, sessionID: "sess_a")
    private static let chatB = SessionRef(machineID: machine, sessionID: "sess_b")

    private static func content(_ title: String) throws -> LiveActivityContent {
        let endpoint = Fixtures.endpoint("Studio")
        var state = AppState(endpoints: [endpoint])
        try state.apply(try Fixtures.event("helloWithSessions"), from: endpoint.id)
        let session = try #require(state.machines[0].sessions.first)
        return LiveActivityContent(session: session, machineName: "Studio", lastToolTitle: title)
    }

    @Test func aDelayedUpdateForAIsIgnoredOnceBIsPinned() throws {
        let late = LiveActivityCommand.update(Self.chatA, try Self.content("A"))
        #expect(LiveActivityRouting.decide(late, pinned: Self.chatB) == .ignore)
        #expect(LiveActivityRouting.decide(late, pinned: nil) == .ignore)
    }

    @Test func aDelayedEndForAIsIgnoredOnceBIsPinned() {
        #expect(LiveActivityRouting.decide(.end(Self.chatA), pinned: Self.chatB) == .ignore)
        #expect(LiveActivityRouting.decide(.end(Self.chatA), pinned: nil) == .ignore)
    }

    @Test func aMatchingUpdateAndAMatchingEndAreApplied() throws {
        let fresh = try Self.content("A")
        #expect(LiveActivityRouting.decide(.update(Self.chatA, fresh), pinned: Self.chatA) == .update(fresh))
        #expect(LiveActivityRouting.decide(.end(Self.chatA), pinned: Self.chatA) == .end)
    }

    @Test func pinningAThenBThenAAgainFollowsTheCurrentPinOnly() throws {
        let forA = LiveActivityCommand.update(Self.chatA, try Self.content("A"))
        let forB = LiveActivityCommand.update(Self.chatB, try Self.content("B"))
        var decisions: [LiveActivityRouting.Decision] = []
        for pinned in [Self.chatA, Self.chatB, Self.chatA] {
            decisions.append(LiveActivityRouting.decide(forA, pinned: pinned))
            decisions.append(LiveActivityRouting.decide(forB, pinned: pinned))
        }
        let a = try Self.content("A")
        let b = try Self.content("B")
        #expect(decisions == [.update(a), .ignore, .ignore, .update(b), .update(a), .ignore])
    }

    @Test func endAllEndsEveryActivityWhateverIsPinned() {
        #expect(LiveActivityRouting.decide(.endAll, pinned: Self.chatA) == .end)
        #expect(LiveActivityRouting.decide(.endAll, pinned: Self.chatB) == .end)
        #expect(LiveActivityRouting.decide(.endAll, pinned: nil) == .end, "logout also clears an activity nobody pins")
    }

    @Test func aStartIsOnlyFinishedWhileItsChatIsStillPinned() {
        #expect(LiveActivityRouting.startStillWanted(Self.chatA, pinned: Self.chatA))
        #expect(!LiveActivityRouting.startStillWanted(Self.chatA, pinned: Self.chatB))
        #expect(!LiveActivityRouting.startStillWanted(Self.chatA, pinned: nil))
    }

    @Test func aFailedStartOfAStaleChatDoesNotClearTheNewPin() {
        // The controller clears the pin after a failed start only when startStillWanted still holds.
        #expect(LiveActivityRouting.startStillWanted(Self.chatA, pinned: Self.chatA), "its own pin: cleared")
        #expect(!LiveActivityRouting.startStillWanted(Self.chatA, pinned: Self.chatB), "B was pinned meanwhile: kept")
    }

    @Test func aQueuedUpdateIsDecidedAgainWhenItRunsAndFindsTheUnpin() throws {
        let queued = LiveActivityCommand.update(Self.chatA, try Self.content("A"))
        #expect(LiveActivityRouting.decide(queued, pinned: Self.chatA) != .ignore, "when it is queued the pin matches")
        #expect(LiveActivityRouting.decide(queued, pinned: nil) == .ignore, "when it runs the owner has unpinned")
    }
}
