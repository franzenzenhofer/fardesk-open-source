import FardeskClient
import FardeskDemo
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// #109: the demo world holds one chat per kind of wait at the computer (STATES.md S5a-S5c), and each of their cards
/// offers what STATES.md names. Real demo data, real presentation types.
struct DemoWaitingKindsTests {
    private func terminalSessions() async throws -> [(session: SessionSummary, service: any FardeskService)] {
        let world = try DemoWorld(replyDelay: .milliseconds(20))
        var found: [(SessionSummary, any FardeskService)] = []
        for machine in world.machines {
            let service = try world.service(for: machine.id)
            for session in try await service.sessions() where session.status == .waiting && session.waitingFor == .terminal {
                found.append((session, service))
            }
        }
        return found
    }

    @Test func theDemoHasOneChatPerKindOfWaitAtTheComputer() async throws {
        let found = try await terminalSessions()
        var typableHandOff = 0, plainHandOff = 0, registryOnly = 0, typablePlan = 0, screenDialog = 0
        for (session, service) in found {
            let items = try await service.activity(sessionID: session.id, before: nil, limit: 200).items
            let shown = items.compactMap { TerminalRequestPresentation($0) }.first
            if let shown, shown.plan != nil {
                // #204: the plan card with the dialog's own buttons, Fix it as a flat full button underneath.
                typablePlan += 1
                #expect(shown.planChoices == [.approveAuto, .approveManual, .revise] && shown.footnote == nil)
                let last = CardFace.terminal(shown, session: session).buttons.last
                #expect(last?.kind == .fixIt && last?.role == .secondary)
            } else if let shown, shown.hasAnswerControl {
                typableHandOff += 1
                #expect(shown.offersFixIt(for: session) && shown.footnote == nil)
            } else if let shown {
                plainHandOff += 1
                #expect(shown.offersFixIt(for: session) && shown.footnote == CardWords.fixItAsksHere)
                #expect(shown.offersTakeover(for: session), "S5b: the card offers Take over")
            } else if try await service.machine().supports(.screenDialogs) {
                // #255: the dialog no request describes, read from the screen, with its numbered choices.
                screenDialog += 1
                let card = try #require(AttentionCard.resolve(session: session, feedShowsRequest: false))
                let read = try await service.screenDialog(sessionID: session.id)
                let face = CardFace.attention(card, session: session, screen: read)
                #expect(face.identifier == "screen-dialog-card" && face.buttons.map(\.identifier) == ["screen-dialog-1", "screen-dialog-2", "fix-it"])
            } else {
                registryOnly += 1
                let card = try #require(AttentionCard.resolve(session: session, feedShowsRequest: false))
                #expect(card.offersTakeover(for: session) && card.offersFixIt(for: session), "S5c: Take over in the bottom area, Fix it on the card")
            }
        }
        #expect((typableHandOff, plainHandOff, registryOnly, typablePlan, screenDialog) == (1, 1, 1, 1, 1), "S5a, S5b, S5c, a plan, a screen dialog")
    }

    /// The demo answers the screen dialog as the daemon does: only into the dialog it showed, then the chat goes on.
    @Test func theDemoTypesAChoiceOnlyIntoTheDialogItShowed() async throws {
        let found = try await terminalSessions()
        let (session, service) = try #require(found.first { $0.session.title == "Pick the model" })
        let read = try #require(try await service.screenDialog(sessionID: session.id).dialog)
        await #expect(throws: (any Error).self) { try await service.answerScreenDialog(sessionID: session.id, ScreenDialogAnswerRequest(id: "other", digit: "1")) }
        try await service.answerScreenDialog(sessionID: session.id, ScreenDialogAnswerRequest(id: read.id, digit: "2"))
        let after = try await service.screenDialog(sessionID: session.id)
        #expect(!after.shown && after.reason != nil, "the chat goes on; the card is today's again until it waits")
    }
}
