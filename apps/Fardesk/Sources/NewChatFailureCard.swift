import FardeskModels
import FardeskStore
import SwiftUI

/// A start that failed, in the chat above the composer (#217), in the one card frame (`CardFrame`): why, in words, and
/// the ways on (`CardFace.newChatFailure`: Try again, Change something, Start with another agent, Report, Close last).
/// The composer below keeps its text.
struct NewChatFailureCard: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    let ref: SessionRef
    let failure: NewChatFailure

    var body: some View {
        // Every way on in sight at once: the card takes the height it needs before the chat above it does (the feed
        // gives way, the composer keeps its own). Only where even that is too little, at 320 pt with the keyboard up,
        // the card scrolls inside the room left above the composer, never under it (2026-12-02: a fixed 280 pt box and
        // an even share with the feed cut "Start with Claude" in half and hid the ways after it).
        ViewThatFits(in: .vertical) {
            card
            ScrollView { card }.scrollIndicatorsFlash(onAppear: true)
        }
        .layoutPriority(1)
        .background(.bar)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("new-chat-failure")
        // The keyboard is still up from the first message: it goes, so every way on is in sight at once.
        .onAppear { Keyboard.dismiss() }
    }

    private var card: some View {
        CardFrame(face: .newChatFailure(failure), ref: ref, report: failure.context, perform: perform) {
            Text(failure.reason)
                .font(.body)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
                .accessibilityIdentifier("new-chat-failure-reason")
        }
        .padding(8)
    }

    private func perform(_ kind: CardButton.Kind) {
        guard case .newChat(let action) = kind else { return }
        switch action {
        case .tryAgain: model.retryNewChat(ref)
        case .changeSomething: coordinator.showNewSession(changing: ref, draft: model.newChatDraft(ref))
        case .startWith(let agentID, _): coordinator.selection = model.startNewChat(replacing: ref, withAgent: agentID) ?? ref
        case .close:
            coordinator.selection = nil
            model.closeNewChat(ref)
        }
    }
}
