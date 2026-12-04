import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// #198: a chat-list row's value is built once and kept (LRU of 256, one slot per chat). Only its own change builds it
/// again: not another chat's change, not a clock tick that leaves its words, not a scroll back.
@MainActor
struct SessionRowValuesTests {
    nonisolated static let now = Date(timeIntervalSince1970: 1_800_000_000)
    nonisolated static let look = SessionRowLook(automaticColours: true, pictureStyle: .emoji)
    private static let machine = UUID()

    nonisolated static let fixtureNames = [
        "autoColoured", "claudeWithCapabilities", "codexIdle", "endedTakeover", "endedWhileWaiting", "endedWhileWorking",
        "futureAgentWithCapabilities", "idleBackground", "idleResume", "labelledByUser", "labelledCustom", "waitingDialog",
        "waitingPermission", "waitingTerminal", "withTasks", "working", "workingStalled",
    ]

    /// An idle chat `id` that changed `secondsAgo` before `now`.
    nonisolated static func chat(_ id: Int, secondsAgo: TimeInterval, fixture: String = "idleResume") throws -> SessionSummary {
        var session = try Fixtures.session(fixture, overriding: ["id": "chat-\(id)"])
        session.updatedAt = now.addingTimeInterval(-secondsAgo)
        return session
    }

    private static func ref(_ session: SessionSummary) -> SessionRef { SessionRef(machineID: machine, sessionID: session.id) }

    /// One pass of the list over `sessions` at `now`: how many values it built.
    private func pass(_ values: SessionRowValues, _ sessions: [SessionSummary], at now: Date, look: SessionRowLook = look) -> Int {
        let before = values.builds
        for session in sessions { _ = values.value(for: Self.ref(session), SessionRowInputs(session: session, look: look, now: now)) }
        return values.builds - before
    }

    @Test("The value is exactly the row the list drew before: words, time, badge, colour, picture", arguments: fixtureNames)
    func sameRowAsBefore(_ name: String) throws {
        let session = try Fixtures.session(name)
        let agents = try Fixtures.machine("withAgents").agents
        for now in [session.updatedAt.addingTimeInterval(5), session.updatedAt.addingTimeInterval(4_000), Self.now] {
            for ending in [false, true] {
                for look in [Self.look, SessionRowLook(automaticColours: false, pictureStyle: .abstract)] {
                    let value = SessionRowValue(SessionRowInputs(session: session, ending: ending, agents: agents, look: look, now: now))
                    #expect(value.model == SessionRowModel(session: session, now: now, pending: ending ? .ending : nil, agents: agents))
                    #expect(value.colour == session.shownColor(automatic: look.automaticColours))
                    #expect(value.picture == ChatPictureChoice(session: session, style: look.pictureStyle))
                }
            }
        }
    }

    @Test("A row of a machine's list takes the machine's agents")
    func machineInputs() throws {
        var machine = MachineState(endpoint: Fixtures.endpoint("Studio"))
        let facts = try Fixtures.machine("withAgents")
        machine.setMachine(facts)
        let session = try Self.chat(1, secondsAgo: 60)
        let inputs = SessionRowInputs(session: session, on: machine, look: Self.look, now: Self.now)
        #expect(inputs.agents == facts.agents && !inputs.ending)
        #expect(SessionRowInputs(session: session, on: nil, look: Self.look, now: Self.now).agents == nil)
    }

    @Test("A clock tick that changes no row's words builds nothing; one whose words change builds that row only")
    func clockTicks() throws {
        // Chat 0 changed 55 s ago ("55s"); the others whole minutes and two seconds ago, so ten seconds change no word.
        let sessions = try [Self.chat(0, secondsAgo: 55)] + (1..<20).map { try Self.chat($0, secondsAgo: Double($0) * 600 + 2) }
        let values = SessionRowValues()
        #expect(pass(values, sessions, at: Self.now) == 20)
        #expect(pass(values, sessions, at: Self.now.addingTimeInterval(1)) == 1, "only '55s' became '56s'")
        #expect(pass(values, sessions, at: Self.now.addingTimeInterval(10)) == 1, "only '56s' became '1m'")
        #expect(pass(values, sessions, at: Self.now.addingTimeInterval(30)) == 0, "a tick later every word is the same")
    }

    @Test("A working chat shows no time: no tick ever builds its row")
    func workingRowsIgnoreTheClock() throws {
        let working = try (0..<10).map { try Self.chat($0, secondsAgo: Double($0) * 7, fixture: "working") }
        let values = SessionRowValues()
        #expect(pass(values, working, at: Self.now) == 10)
        for minutes in [1.0, 5, 59, 600] {
            #expect(pass(values, working, at: Self.now.addingTimeInterval(minutes * 60)) == 0)
        }
    }

    @Test("A change of one chat builds that chat's row and no other")
    func oneChatChanges() throws {
        var sessions = try (0..<30).map { try Self.chat($0, secondsAgo: Double($0) * 600 + 2) }
        let values = SessionRowValues()
        #expect(pass(values, sessions, at: Self.now) == 30)
        sessions[7].label = SessionLabel(name: "Renamed", color: nil, pinned: true)
        #expect(pass(values, sessions, at: Self.now) == 1)
        sessions[12] = try Fixtures.session("waitingPermission", overriding: ["id": "chat-12"])
        #expect(pass(values, sessions, at: Self.now) == 1)
        #expect(pass(values, sessions, at: Self.now) == 0)
        #expect(pass(values, sessions, at: Self.now, look: SessionRowLook(automaticColours: false, pictureStyle: .emoji)) == 30,
                "a setting every row reads builds every row, once")
    }

    @Test("A scroll back finds the values kept; past 256 chats the least recently shown one goes")
    func scrollBack() throws {
        let sessions = try (0..<300).map { try Self.chat($0, secondsAgo: Double($0) * 600 + 2) }
        let values = SessionRowValues()
        #expect(pass(values, Array(sessions[0..<30]), at: Self.now) == 30)
        #expect(pass(values, Array(sessions[30..<90]), at: Self.now) == 60)
        #expect(pass(values, Array(sessions[0..<30]), at: Self.now) == 0, "scrolled back: all kept")
        #expect(pass(values, Array(sessions[90..<300]), at: Self.now) == 210)
        #expect(values.count == SessionRowValues.limit)
        #expect(pass(values, Array(sessions[299...]), at: Self.now) == 0, "the newest are kept")
        #expect(pass(values, Array(sessions[30..<31]), at: Self.now) == 1, "the least recently shown went")
    }
}
