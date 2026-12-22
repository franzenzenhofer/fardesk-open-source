import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// A draft is the owner's own words: every path that clears the app's data takes it from memory and disk, a message the
/// outbox took is no draft any more, and a closed new chat takes its draft along.
@MainActor
struct DraftClearingTests {
    private static let picture = DraftAttachment(id: UUID(), kind: .picture, name: "picture-1.jpg", mediaType: "image/jpeg", data: Data([1, 2, 3]))

    /// A draft with a picture, on disk.
    private func keepOnDisk(_ model: AppModel, _ key: DraftKey, text: String = "unsent words") {
        model.drafts.keep(ComposerDraft(text: text, attachments: [Self.picture]), for: key)
        model.drafts.flush()
        model.drafts.writer.flush()
    }

    /// What the next start of the app would find.
    private func nextStart(_ sandbox: StoreSandbox) async -> DraftStore {
        let store = DraftStore(files: sandbox.drafts)
        await store.load()
        return store
    }

    private func expectNothingLeft(_ model: AppModel, _ key: DraftKey, _ sandbox: StoreSandbox) async {
        #expect(!model.drafts.hasDraft(key), "the draft left memory")
        #expect(!FileManager.default.fileExists(atPath: sandbox.drafts.directory.path), "the draft folder left the disk")
        #expect(!(await nextStart(sandbox).hasDraft(key)))
    }

    /// A started model with one machine (nobody answers) and a draft with a picture on disk in its chat "s1".
    private func withStudioDraft(_ body: (AppModel, SessionRef, StoreSandbox) async throws -> Void) async throws {
        try await StoreSandbox.with { sandbox in
            let (model, machines) = try await sandbox.startedModelWithDeadMachines(["Studio"])
            let ref = SessionRef(machineID: machines[0].id, sessionID: "s1")
            keepOnDisk(model, DraftKey(ref))
            try await body(model, ref, sandbox)
            model.stop()
        }
    }

    /// A hub model whose hub is "Zed", with a Coordinator draft on disk; `others` are listed next to the hub.
    private func withCoordinatorDraft(others: [String] = [], _ body: (AppModel, UUID, StoreSandbox) async throws -> Void) async throws {
        try await StoreSandbox.with { sandbox in
            let listed = others.map { HubMachine(name: $0, online: true) } + [HubMachine(name: "Zed", online: true, hub: true)]
            let model = sandbox.hubModel(listing: listed, hub: "Zed")
            await model.drafts.load()
            keepOnDisk(model, .coordinator)
            try await body(model, try #require(model.hubMachineID), sandbox)
        }
    }

    @Test func logoutTakesEveryDraft() async throws {
        try await withStudioDraft { model, ref, sandbox in
            keepOnDisk(model, .coordinator)
            await model.logout(apnsToken: nil)
            await expectNothingLeft(model, DraftKey(ref), sandbox)
            #expect(!model.drafts.hasDraft(.coordinator))
        }
    }

    @Test func aRemoteWipeTakesEveryDraft() async throws {
        try await withStudioDraft { model, ref, sandbox in
            model.drafts.setBanner(.quote(messageID: "m1", excerpt: "quoted"), for: DraftKey(ref))
            model.wipe()
            await expectNothingLeft(model, DraftKey(ref), sandbox)
            #expect(model.drafts.banners.isEmpty)
        }
    }

    @Test func aFactoryResetTakesEveryDraft() async throws {
        try await withStudioDraft { model, ref, sandbox in
            let name = "fardesk.tests.\(UUID().uuidString)"
            let settings = SavedSettings(defaults: try #require(UserDefaults(suiteName: name)), domain: name)
            await model.resetFardesk(apnsToken: nil, settings: settings)
            await expectNothingLeft(model, DraftKey(ref), sandbox)
        }
    }

    @Test func forgettingAMachineTakesItsDraftsAndLeavesTheOthers() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, machines) = try await sandbox.startedModelWithDeadMachines(["Studio", "Laptop"])
            let studio = DraftKey(SessionRef(machineID: machines[0].id, sessionID: "s1"))
            let laptop = DraftKey(SessionRef(machineID: machines[1].id, sessionID: "s1"))
            keepOnDisk(model, studio, text: "for the studio")
            keepOnDisk(model, laptop, text: "for the laptop")
            model.removeMachine(id: machines[0].id)
            model.drafts.writer.flush()
            #expect(!model.drafts.hasDraft(studio) && model.drafts.hasDraft(laptop))
            let next = await nextStart(sandbox)
            #expect(!next.hasDraft(studio) && next.text(laptop) == "for the laptop")
            model.stop()
        }
    }

    @Test func aMachineTheHubNoLongerListsTakesItsDrafts() async throws {
        try await withCoordinatorDraft(others: ["Aaa"]) { model, _, sandbox in
            let aaa = try #require(model.machines.endpoints.first { $0.name == "Aaa" })
            let key = DraftKey(SessionRef(machineID: aaa.id, sessionID: "s1"))
            keepOnDisk(model, key)
            model.applyHub(HubState(hub: "Zed", checkedAt: Date(), machines: [HubMachine(name: "Zed", online: true, hub: true)]))
            model.drafts.writer.flush()
            #expect(!model.drafts.hasDraft(key) && model.drafts.hasDraft(.coordinator), "the hub's own Coordinator draft stays")
            #expect(!(await nextStart(sandbox).hasDraft(key)))
        }
    }

    @Test func forgettingTheHubTakesTheCoordinatorsDraft() async throws {
        try await withCoordinatorDraft { model, hub, sandbox in
            model.forgetMachineInMemory(hub)
            model.drafts.writer.flush()
            #expect(!model.drafts.hasDraft(.coordinator))
            #expect(!(await nextStart(sandbox).hasDraft(.coordinator)))
        }
    }

    @Test func theMessageTheOutboxTookIsNoDraftOnDisk() async throws {
        try await withStudioDraft { model, ref, sandbox in
            _ = await model.submit(OutgoingMessage(text: "unsent words"), to: ref, from: .composer)
            #expect(model.outbox.pending(for: ref).count == 1, "the outbox has the message")
            #expect(!model.drafts.hasDraft(DraftKey(ref)))
            // The draft leaves the disk right after the kept outbox has the message (CXA-7).
            model.outboxKeeper.writer.flush()
            model.drafts.writer.flush()
            #expect(!(await nextStart(sandbox).hasDraft(DraftKey(ref))), "written at once, no pause")
            #expect(sandbox.drafts.storedIDs().isEmpty)
        }
    }

    /// A reply typed into a notification, a message sent again and Fix it's question are not what stands in the composer.
    @Test func aMessageFromElsewhereLeavesTheComposersDraftAlone() async throws {
        try await withStudioDraft { model, ref, sandbox in
            _ = await model.handle(.reply("from the lock screen", PushTarget(machine: "Studio", sessionID: "s1", requestID: nil)))
            #expect(model.outbox.pending(for: ref).map(\.text) == ["from the lock screen"])
            #expect(model.drafts.text(DraftKey(ref)) == "unsent words", "the half-typed message is still in the composer")
            #expect(model.drafts.fileIDs(DraftKey(ref)) == [Self.picture.id], "with its picture")
            model.outboxKeeper.writer.flush()
            model.drafts.writer.flush()
            #expect(await nextStart(sandbox).text(DraftKey(ref)) == "unsent words", "and on disk")
        }
    }

    @Test func aMessageIntoAnEndedChatClearsItsDraftWhenQueued() async throws {
        try await withStudioDraft { model, ref, _ in
            _ = await model.resumeAndSend(OutgoingMessage(text: "unsent words"), in: ref, from: .composer)
            #expect(!model.drafts.hasDraft(DraftKey(ref)), "the message waits in the chat as Not sent, not in the composer")
        }
    }

    @Test func theCoordinatorKeepsOneDraftAndItsFirstMessageClearsIt() async throws {
        try await withCoordinatorDraft { model, hub, _ in
            #expect(model.draftKey(for: .pendingCoordinator(on: hub)) == .coordinator)
            #expect(model.draftKey(for: SessionRef(machineID: hub, sessionID: "s1")) == .chat(machineID: hub, sessionID: "s1"))
            model.askCoordinatorQueued(OutgoingMessage(text: "unsent words"), on: hub, from: .composer)
            #expect(!model.drafts.hasDraft(.coordinator))
        }
    }

    @Test func anOwnAnswerTheComputerDidNotTakeKeepsTheDraft() async throws {
        try await withStudioDraft { model, ref, _ in
            let taken = await model.sendOwnAnswer(.plan(requestID: "r1"), text: "unsent words", in: ref)
            #expect(!taken && model.drafts.text(DraftKey(ref)) == "unsent words")
        }
    }

    @Test func anOwnAnswerTheComputerTookKeepsANewerDraftWithItsFile() async throws {
        try await DialogTests().withModel(answering: { _ in
            Thread.sleep(forTimeInterval: 0.4)
            return DialogTests.accepted
        }) { model, _, ref in
            let key = model.draftKey(for: ref)
            let newer = Self.picture
            // The owner sends the answer, then types a new draft and adds a file while it is in flight.
            let call = Task { await model.sendOwnAnswer(.plan(requestID: "r1"), text: "old words", in: ref) }
            try await Task.sleep(for: .milliseconds(100))
            model.drafts.keep(ComposerDraft(text: "new words", attachments: [newer]), for: key)
            let taken = await call.value
            #expect(taken, "the computer took the answer")
            #expect(model.drafts.text(key) == "new words", "the newer draft stays")
            #expect(model.drafts.fileIDs(key) == [newer.id], "its file stays")
        }
    }

    @Test func anOwnAnswerTheComputerTookWithNothingNewerLeavesNoDraft() async throws {
        try await DialogTests().withModel { model, _, ref in
            let key = model.draftKey(for: ref)
            model.drafts.keep(ComposerDraft(text: "old words"), for: key)
            let taken = await model.sendOwnAnswer(.plan(requestID: "r1"), text: "old words", in: ref)
            #expect(taken && !model.drafts.hasDraft(key), "an answer with nothing typed after it leaves no draft")
        }
    }

    @Test func aRefusedOwnAnswerRetainsTheSubmittedWork() async throws {
        try await DialogTests().withModel(answering: { request in
            if request.path.hasSuffix("/permission/r1") {
                return LocalHTTPResponse(status: "400 Bad Request", body: Data(#"{"error":{"code":"invalid_request","message":"refused"}}"#.utf8))
            }
            return DialogTests.accepted
        }) { model, _, ref in
            let key = model.draftKey(for: ref)
            model.drafts.keep(ComposerDraft(text: "old words"), for: key)
            let taken = await model.sendOwnAnswer(.plan(requestID: "r1"), text: "old words", in: ref)
            #expect(!taken, "the computer refused")
            #expect(model.drafts.text(key) == "old words", "a refusal keeps the submitted work")
        }
    }

    @Test func aClosedNewChatTakesItsDraft() async throws {
        try await withStudioDraft { model, studio, sandbox in
            let ref = model.createChat(NewSessionRequest(cwd: "/work", prompt: "x", worktree: false, model: nil), on: studio.machineID)
            keepOnDisk(model, DraftKey(ref))
            model.closeNewChat(ref)
            model.drafts.writer.flush()
            #expect(!model.drafts.hasDraft(DraftKey(ref)))
            #expect(!(await nextStart(sandbox).hasDraft(DraftKey(ref))))
            #expect(model.drafts.hasDraft(DraftKey(studio)), "another chat's draft stays")
        }
    }

    @Test func aDraftSurvivesTheAppGoingToTheBackgroundAndARestart() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, machines) = try await sandbox.startedModelWithDeadMachines(["Studio"])
            let key = DraftKey(SessionRef(machineID: machines[0].id, sessionID: "s1"))
            model.drafts.keep(ComposerDraft(text: "typed before the phone locked"), for: key)
            model.stop()
            model.drafts.writer.flush()
            let restarted = AppModel(configuration: sandbox.configuration())
            await restarted.start()
            #expect(restarted.drafts.text(key) == "typed before the phone locked")
            restarted.stop()
        }
    }
}
