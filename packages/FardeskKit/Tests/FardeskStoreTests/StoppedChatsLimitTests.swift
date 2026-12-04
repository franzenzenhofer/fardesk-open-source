import FardeskFixtures
import FardeskModels
import Foundation
import Testing

@testable import FardeskStore

@Suite("Stopped chats fill the list up to 10 rows, always up to 5 of them")
struct StoppedChatsLimitTests {
    /// `live` working chats and `stopped` ended ones; stopped chat `n` stopped `n` minutes before the newest.
    private func chats(live: Int, stopped: Int) throws -> [SessionSummary] {
        let working = try (0..<live).map { try SessionTouch.session("live\($0)", "working", at: 0) }
        let ended = try (0..<stopped).map { try SessionTouch.session("stopped\($0)", "ended", at: -60 * Double($0)) }
        return working + ended
    }

    private func listed(_ sessions: [SessionSummary]) -> [String] {
        let cut = StoppedChatsLimit.cut(sessions)
        return sessions.map(\.id).filter { !cut.contains($0) }
    }

    @Test("The limit is max(5, 10 - live)", arguments: [(0, 10), (3, 7), (5, 5), (9, 5), (20, 5)])
    func limit(live: Int, stopped: Int) {
        #expect(StoppedChatsLimit.limit(live: live) == stopped)
    }

    @Test(
        "Live and stopped rows shown, with 12 stopped chats listed by the computer",
        arguments: [(0, 10), (3, 7), (5, 5), (9, 5), (20, 5)]
    )
    func table(live: Int, stoppedShown: Int) throws {
        let sessions = try chats(live: live, stopped: 12)
        let shown = listed(sessions)
        #expect(shown.count == live + stoppedShown)
        #expect(shown.filter { $0.hasPrefix("stopped") } == (0..<stoppedShown).map { "stopped\($0)" }, "the newest stopped win")
    }

    @Test("Fewer stopped chats than the limit: none is cut")
    func fewerThanTheLimit() throws {
        #expect(StoppedChatsLimit.cut(try chats(live: 0, stopped: 4)).isEmpty)
        #expect(StoppedChatsLimit.cut(try chats(live: 9, stopped: 5)).isEmpty)
        #expect(StoppedChatsLimit.cut(try chats(live: 3, stopped: 7)).isEmpty)
        #expect(StoppedChatsLimit.cut(try chats(live: 3, stopped: 8)) == ["stopped7"])
    }

    @Test("Pinned chats and chats that need the owner are not counted and never cut")
    func pinnedAndNeedsYou() throws {
        let needsYou = try (0..<6).map { try SessionTouch.session("asks\($0)", "waiting", at: 0, waitingFor: "permission") }
        let pinnedLive = try (0..<3).map { try SessionTouch.session("pinned-live\($0)", "idle", at: 0, pinned: true) }
        let pinnedStopped = try SessionTouch.session("pinned-stopped", "ended", at: -99_999, pinned: true)
        let sessions = needsYou + pinnedLive + [pinnedStopped] + (try chats(live: 0, stopped: 12))
        let cut = StoppedChatsLimit.cut(sessions)
        #expect(cut.count == 2, "nothing counted as live: up to 10 stopped show")
        #expect(!cut.contains("pinned-stopped"), "the oldest, but pinned")
        #expect(cut == ["stopped10", "stopped11"])
    }

    @Test("The stop time of the list decides which stopped chats are the newest")
    func stopTimeDecides() throws {
        let sessions = try chats(live: 5, stopped: 6)
        let stoppedAt = ["stopped5": SessionTouch.base.addingTimeInterval(600)]
        #expect(StoppedChatsLimit.cut(sessions, stoppedAt: stoppedAt) == ["stopped4"])
    }

    @Test("A machine lists the newest stopped chats and keeps the cut ones for Older chats")
    func machineListAndOlderChats() throws {
        var machine = MachineState(endpoint: Fixtures.endpoint("Studio"))
        machine.apply(.hello(machine: try Fixtures.machine(), sessions: try chats(live: 8, stopped: 10)))
        #expect(machine.listedSessions.count == 8 + 5)
        #expect(machine.cutSessions.map(\.id) == (5..<10).map { "stopped\($0)" })
        let older = OlderChats.older(all: [], machine: machine)
        #expect(Set(older.map(\.id)) == Set((5..<10).map { "stopped\($0)" }), "every cut chat is reachable before any read")
        let read = try SessionTouch.session("stopped7", "ended", at: -999_999)
        #expect(OlderChats.older(all: [read], machine: machine).count == 5, "the machine's own copy wins over the read")
    }

    @Test("Ending one more chat moves the oldest shown stopped chat into Older chats at once")
    func endingAChat() throws {
        var machine = MachineState(endpoint: Fixtures.endpoint("Studio"))
        machine.apply(.hello(machine: try Fixtures.machine(), sessions: try chats(live: 5, stopped: 5)))
        #expect(machine.cutSessions.isEmpty)
        machine.apply(.session(try SessionTouch.session("live0", "ended", at: 60)))
        #expect(machine.listedSessions.filter { $0.status == .ended }.count == 6, "4 live now: up to 6 stopped")
        machine.apply(.session(try SessionTouch.session("live9", "working", at: 70)))
        machine.apply(.session(try SessionTouch.session("live10", "working", at: 80)))
        #expect(machine.cutSessions.map(\.id) == ["stopped4"])
    }
}
