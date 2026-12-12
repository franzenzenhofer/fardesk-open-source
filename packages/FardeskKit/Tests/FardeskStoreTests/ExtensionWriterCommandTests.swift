import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

private final class CommandLog: @unchecked Sendable {
    private let lock = NSLock()
    private var all: [LiveActivityCommand] = []
    var commands: [LiveActivityCommand] { lock.withLock { all } }
    func note(_ command: LiveActivityCommand) { lock.withLock { all.append(command) } }
}

/// Holds the writer's hand-over to the controller open until the test lets go: the real interleaving of R13, no fake.
private actor HandOverGate {
    private var opened = false
    private var waiting: CheckedContinuation<Void, Never>?
    private var arrived: CheckedContinuation<Void, Never>?
    private var hasArrived = false

    func hold() async {
        hasArrived = true
        arrived?.resume()
        arrived = nil
        guard !opened else { return }
        await withCheckedContinuation { waiting = $0 }
    }

    func waitUntilHeld() async {
        guard !hasArrived else { return }
        await withCheckedContinuation { arrived = $0 }
    }

    func open() {
        opened = true
        waiting?.resume()
        waiting = nil
    }
}

/// R13 (#425): the writer names the chat every command is for, so the controller can drop what is late.
struct ExtensionWriterCommandTests {
    private func liveState() throws -> (AppState, SessionRef) {
        let endpoint = Fixtures.endpoint("Studio")
        var state = AppState(endpoints: [endpoint])
        try state.apply(try Fixtures.event("helloWithSessions"), from: endpoint.id)
        let live = try #require(state.machines[0].sessions.first { $0.status == .working || $0.status == .waiting })
        return (state, SessionRef(machineID: endpoint.id, sessionID: live.id))
    }

    /// A writer that logs its commands, with `chat` pinned and `state` handed over (nothing flushed yet).
    private static func pinnedWriter(_ chat: SessionRef, _ state: AppState) async -> (ExtensionWriter, CommandLog) {
        let log = CommandLog()
        let writer = ExtensionWriter(store: nil, delay: .milliseconds(20), onLiveActivity: { log.note($0) })
        await writer.setPinned(chat)
        await writer.submit(state)
        return (writer, log)
    }

    @Test func anUpdateNamesTheChatItWasComputedFor() async throws {
        let (state, chat) = try liveState()
        let (writer, log) = await Self.pinnedWriter(chat, state)
        await writer.flush()
        guard case .update(let ref, _) = try #require(log.commands.last) else {
            Issue.record("expected an update, got \(log.commands)")
            return
        }
        #expect(ref == chat)
    }

    @Test func aChatThatIsNoLongerLiveEndsOnlyItsOwnActivity() async throws {
        let (state, _) = try liveState()
        let gone = SessionRef(machineID: state.machines[0].id, sessionID: "sess_no_longer_there")
        let (writer, log) = await Self.pinnedWriter(gone, state)
        await writer.flush()
        #expect(log.commands == [.end(gone)])
    }

    @Test func aResultForAStaysForAEvenWhenBIsPinnedWhileItIsHandedOver() async throws {
        let (state, chatA) = try liveState()
        let chatB = SessionRef(machineID: chatA.machineID, sessionID: "sess_other")
        let log = CommandLog()
        let gate = HandOverGate()
        let writer = ExtensionWriter(store: nil, delay: .milliseconds(20), onLiveActivity: { command in
            await gate.hold()
            log.note(command)
        })
        await writer.setPinned(chatA)
        await writer.submit(state)
        let flushing = Task { await writer.flush() }
        await gate.waitUntilHeld()
        await writer.setPinned(chatB)
        await gate.open()
        await flushing.value

        let command = try #require(log.commands.first)
        #expect(log.commands.count == 1)
        #expect(LiveActivityRouting.decide(command, pinned: chatB) == .ignore, "B stays as it is")
        #expect(LiveActivityRouting.decide(command, pinned: chatA) != .ignore)
    }

    @Test func logoutEndsAllAtOnceAndNoStaleContentFollows() async throws {
        let (state, chat) = try liveState()
        let (writer, log) = await Self.pinnedWriter(chat, state)
        await writer.submitLoggedOut()
        await writer.flush()
        try await Task.sleep(for: .milliseconds(100))
        #expect(log.commands == [.endAll], "the pending update never goes out after the logout")
    }
}
