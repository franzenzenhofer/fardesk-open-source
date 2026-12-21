import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// What the app announces through `onStateChange`: the widget writer and the Live Activity follow it.
private final class AnnouncedStates: @unchecked Sendable {
    private let lock = NSLock()
    private var states: [AppState] = []
    func append(_ state: AppState) { lock.withLock { states.append(state) } }
    var last: AppState? { lock.withLock { states.last } }
}

/// H4, M28, L25: everything about a login is gone after a wipe, and one forgotten machine takes only its own things.
@MainActor
struct ForgetLoginTests {
    private func feed() -> FeedSnapshot { FeedSnapshot(activities: [], nextBefore: nil) }

    @Test func aWipeEmptiesTheOutboxTheNoticesAndEveryChatDictionaryAndAnnouncesTheEmptyState() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, machines) = try await sandbox.startedModelWithDeadMachines(["Studio"])
            let seen = AnnouncedStates()
            model.onStateChange = { seen.append($0) }
            let ref = SessionRef(machineID: machines[0].id, sessionID: "s1")
            _ = await model.submit(OutgoingMessage(text: "queued of the old login"), to: ref)
            model.tell("something was said", failed: false)
            _ = model.createChat(NewSessionRequest(cwd: "/work", prompt: "x", worktree: false, model: nil), on: machines[0].id)
            model.coordinatorSeenAt = Date()
            #expect(!model.outbox.messages.isEmpty && !model.notices.isEmpty && !model.newChats.isEmpty)

            model.wipe()

            #expect(model.outbox.messages.isEmpty, "the old login's message must not reach a machine paired later under the same name")
            #expect(model.notices.isEmpty && model.newChats.isEmpty && model.browsed.isEmpty && model.stepLogs.isEmpty)
            #expect(model.startedSessions.isEmpty && model.repairs.runs.isEmpty && model.coordinatorSessionID == nil && model.coordinatorSeenAt == nil)
            #expect(model.needsYou.isEmpty && model.onlineMachines.isEmpty)
            #expect(seen.last?.machines.isEmpty == true, "the widget snapshot and the Live Activity are told the state is empty")
            model.stop()
        }
    }

    /// #425: a logout ends every Live Activity at once, not only the pinned one after the widget's quiet second.
    @Test func aWipeTellsTheExtensionsThatNobodyIsLoggedIn() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, _) = try await sandbox.startedModelWithDeadMachines(["Studio"])
            var loggedOut = 0
            model.onLoggedOut = { loggedOut += 1 }
            model.wipe()
            #expect(loggedOut == 1, "the writer's submitLoggedOut (endAll) runs once per wipe")
            model.stop()
        }
    }

    @Test func forgettingOneMachineTakesItsMessagesAndCachedChatsAndLeavesTheOthers() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, machines) = try await sandbox.startedModelWithDeadMachines(["Studio", "Laptop"])
            let studio = SessionRef(machineID: machines[0].id, sessionID: "s1")
            let laptop = SessionRef(machineID: machines[1].id, sessionID: "s1")
            try sandbox.cache.saveFeed(feed(), machineID: studio.machineID, sessionID: "s1")
            try sandbox.cache.saveFeed(feed(), machineID: laptop.machineID, sessionID: "s1")
            _ = await model.submit(OutgoingMessage(text: "for the studio"), to: studio)
            _ = await model.submit(OutgoingMessage(text: "for the laptop"), to: laptop)
            let seen = AnnouncedStates()
            model.onStateChange = { seen.append($0) }

            model.removeMachine(id: studio.machineID)

            #expect(model.outbox.pending(for: studio).isEmpty && model.outbox.pending(for: laptop).count == 1)
            #expect(sandbox.cache.loadFeed(machineID: studio.machineID, sessionID: "s1") == nil, "its cached chats leave the disk")
            #expect(sandbox.cache.loadFeed(machineID: laptop.machineID, sessionID: "s1") != nil)
            #expect(seen.last?.machines.map(\.id) == [laptop.machineID], "the badge list, widget and Live Activity follow")
            model.stop()
        }
    }

    /// #338: the machine list decides what exists, so it is saved first; a token the Keychain refuses to delete is
    /// reported on its own and does not bring the machine back at the next start.
    @Test func aTokenThatCannotBeDeletedDoesNotBringTheForgottenMachineBack() async throws {
        try await StoreSandbox.with { sandbox in
            struct Refused: Error {}
            let file = sandbox.fileTokens
            let tokens = TokenStore(
                load: file.load, save: file.save, delete: { _ in throw Refused() }, storedMachineIDs: file.storedMachineIDs,
                deleteAll: file.deleteAll
            )
            let (model, machines) = try await sandbox.startedModelWithDeadMachines(["Studio", "Laptop"], tokens: tokens)
            model.stop()

            model.removeMachine(id: machines[0].id)
            model.cacheWriter.flush()

            #expect(try sandbox.machinesFile.load().endpoints.map(\.id) == [machines[1].id], "the saved list no longer has it")
            #expect(model.lastError?.contains("login") == true, "the failed token delete is reported: \(model.lastError ?? "nothing")")
        }
    }

    /// #339: reports queued under the old login name its machines; they must not reach a machine paired later.
    @Test func aQueuedReportIsGoneAfterAWipe() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, _) = try await sandbox.startedModelWithDeadMachines(["Studio"])
            model.stop()
            model.enqueueReport(message: "from the old login", area: "test", code: nil, machineID: nil)
            #expect(!model.configuration.telemetry.pending.isEmpty)

            model.wipeEverything(reason: nil)

            #expect(model.configuration.telemetry.pending.isEmpty)
        }
    }

    @Test func theCacheWriterDoesNotBringAForgottenMachineBack() async throws {
        try await StoreSandbox.with { sandbox in
            let machineID = UUID()
            let writer = CacheWriter(cache: sandbox.cache, machinesFile: sandbox.machinesFile, delay: 0.01)
            writer.saveFeed(feed(), machineID: machineID, sessionID: "s1")
            try writer.forget(machineID: machineID)
            writer.flush()
            #expect(sandbox.cache.loadFeed(machineID: machineID, sessionID: "s1") == nil, "a queued write is dropped, not written after the removal")
        }
    }
}
