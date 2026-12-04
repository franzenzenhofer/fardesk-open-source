import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// #236: a chat idle for days is resumed. An older daemon says "working" and "stalled since the last line, days ago" in
/// the same update, for the half second until the first new line lands: the chat flashed a stall card nobody could read.
struct ResumedStallTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func machine(with session: SessionSummary) throws -> MachineState {
        var machine = MachineState(endpoint: Fixtures.endpoint("Studio"))
        machine.apply(.hello(machine: try Fixtures.machine(), sessions: [session]))
        return machine
    }

    @Test func aStallThatComesWithTheStartOfTheTurnShowsNothing() throws {
        let idle = try Fixtures.session("workingStalled", overriding: ["status": "idle", "stalledSince": NSNull()])
        var machine = try machine(with: idle)
        machine.apply(.session(try Fixtures.session("workingStalled")))
        let resumed = try #require(machine.sessions.first)
        #expect(resumed.status == .working && resumed.stalledSince == nil)
        #expect(!resumed.isStalled && !resumed.needsYou)
        #expect(AttentionCard.resolve(session: resumed, feedShowsRequest: false, now: now) == nil)
        #expect(SessionRowGlyph(session: resumed).symbolName != FardeskSymbol.waiting)
    }

    @Test func aStallOfATurnThatAlreadyWorkedShows() throws {
        let stalled = try Fixtures.session("workingStalled")
        var machine = try machine(with: try Fixtures.session("workingStalled", overriding: ["stalledSince": NSNull()]))
        machine.apply(.session(stalled))
        let shown = try #require(machine.sessions.first)
        #expect(shown.isStalled && shown.needsYou)
        let since = try #require(stalled.stalledSince)
        let minutes = StallWords.minutes(since: since, now: now)
        #expect(AttentionCard.resolve(session: shown, feedShowsRequest: false, now: now) == .stalled(minutes: minutes))
    }

    @Test func aFullListKeepsItsStallBecauseItDoesNotKnowTheStepBefore() throws {
        let idle = try Fixtures.session("workingStalled", overriding: ["status": "idle", "stalledSince": NSNull()])
        var machine = try machine(with: idle)
        machine.apply(.hello(machine: try Fixtures.machine(), sessions: [try Fixtures.session("workingStalled")]))
        #expect(machine.sessions.first?.isStalled == true)
    }

    @Test func theRuleAloneDropsOnlyAStallThatStartsTheTurn() throws {
        let stalled = try Fixtures.session("workingStalled")
        for (name, wasWorking) in [("idleResume", false), ("endedTakeover", false), ("waitingTerminal", false), ("working", true)] {
            let previous = try Fixtures.session(name)
            #expect(stalled.withStallChecked(after: previous).isStalled == wasWorking, "\(name)")
        }
        let idle = try Fixtures.session("idleResume")
        #expect(idle.withStallChecked(after: idle) == idle)
    }
}
