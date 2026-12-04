import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// #212: the search's net puts a text into the Coordinator's composer; what the owner typed there is never lost.
@MainActor
struct CoordinatorFillTests {
    nonisolated private static let ask = "Find my chat about \"widget\"."

    @Test("The text joins what the owner typed: his words first, the new text after a blank line, never twice", arguments: [
        ("", ask),
        ("  \n", ask),
        ("Also check the hub", "Also check the hub\n\n\(ask)"),
        ("Also check the hub \n\n", "Also check the hub\n\n\(ask)"),
        ("Also check the hub\n\n\(ask)", "Also check the hub\n\n\(ask)"),
        ("\(ask)\n", "\(ask)\n"),
    ])
    func joined(draft: String, expected: String) {
        #expect(ComposerFill.joined(draft: draft, adding: Self.ask) == expected)
    }

    @Test("No machine: no net, nothing to fill")
    func noMachine() async throws {
        try await StoreSandbox.with { sandbox in
            let model = AppModel(configuration: sandbox.configuration())
            #expect(!model.offersCoordinator)
            #expect(model.fillCoordinatorComposer(Self.ask) == nil)
        }
    }

    @Test("The text goes into the Coordinator's one draft, before and after its chat exists, after what the owner typed")
    func fillsTheComposerTheScreenShows() async throws {
        try await StoreSandbox.with { sandbox in
            let model = sandbox.hubModel(listing: [HubMachine(name: "Zed", online: true, hub: true)], hub: "Zed")
            #expect(model.offersCoordinator)
            let pending = try #require(model.fillCoordinatorComposer(Self.ask))
            #expect(pending.isPendingCoordinator && model.drafts.text(.coordinator) == Self.ask)
            #expect(model.draftKey(for: pending) == .coordinator, "the composer of the first message reads the same draft")
            #expect(model.drafts.takeFocusRequest(.coordinator), "a text put in from elsewhere asks for the keyboard, once")
            #expect(!model.drafts.takeFocusRequest(.coordinator))
            model.setCoordinatorSession("coord")
            let chat = try #require(model.coordinatorRef)
            #expect(model.draftKey(for: chat) == .coordinator, "the Coordinator's chat reads the same draft")
            model.drafts.setText("Also check the hub", for: .coordinator)
            #expect(model.fillCoordinatorComposer(Self.ask) == chat)
            #expect(model.drafts.text(.coordinator) == "Also check the hub\n\n\(Self.ask)", "the owner's words stay, first")
            let fills = model.drafts.fillCount(.coordinator)
            model.fillCoordinatorComposer(Self.ask)
            #expect(model.drafts.text(.coordinator) == "Also check the hub\n\n\(Self.ask)", "a second tap adds nothing")
            #expect(model.drafts.fillCount(.coordinator) > fills, "a field on screen is told to take the text again")
            model.drafts.clear(.coordinator)
            #expect(model.drafts.text(.coordinator).isEmpty, "sent: the composer is empty again")
            let other = SessionRef(machineID: chat.machineID, sessionID: "other")
            #expect(model.draftKey(for: other) != .coordinator, "another chat's composer has its own draft")
            model.stop()
        }
    }

    @Test("A Coordinator switched off on its machine: no net")
    func switchedOff() async throws {
        try await StoreSandbox.with { sandbox in
            let model = sandbox.hubModel(listing: [HubMachine(name: "Zed", online: true, hub: true)], hub: "Zed")
            let off = try Fixtures.decode(Machine.self, "Machine", "macosWithClaude", overriding: ["coordinatorEnabled": false])
            model.apply(.hello(machine: off, sessions: []), from: HubIdentity.machineID(name: "Zed"))
            #expect(!model.coordinatorEnabled && !model.offersCoordinator)
            model.stop()
        }
    }
}
