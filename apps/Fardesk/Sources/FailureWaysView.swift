import FardeskStore
import SwiftUI

/// The controls of a failure of a computer, drawn only from `AppModel.failureWays` (round 15 rows 3.3 and 3.4): Try
/// again, and "Report to the Coordinator" with the Coordinator's symbol when the computer recorded the failure. One tap
/// sends the report; the control then says "Reported" (a tap opens the chat that got it, sending nothing) or "Kept,
/// sends later". Every surface in `FailureSurface` draws its controls here (the alert draws the same list as buttons).
struct FailureWaysView: View {
    enum Look {
        /// Small borderless words in a line, under a notice, a step or a message (two lines when they do not fit).
        case inline
        /// Full-width buttons under the ways on of a card.
        case card
    }

    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    let failure: FailureContext
    var look = Look.inline
    /// False where the surface has a Try again of its own (`FailureSurface.ownTryAgain`).
    var showsTryAgain = true
    /// Runs before Try again (a notice goes away; the new attempt says how it goes).
    var beforeTryAgain: () -> Void = {}

    private var ways: [FailureWay] {
        model.failureWays(for: failure).filter { showsTryAgain || $0 != .tryAgain }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            controls
            // The repair Fix it started for this failure shows here, where it was tapped (#566).
            RepairStatusView(target: model.repairTarget(for: failure))
        }
        .onChange(of: ways.first(where: \.isReport)) { old, new in
            Haptics.play(StateTick.tick(for: .reportChanged(from: old, to: new)))
        }
    }

    @ViewBuilder private var controls: some View {
        if !ways.isEmpty {
            switch look {
            case .inline:
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 16) { buttons }
                    VStack(alignment: .leading, spacing: 8) { buttons }
                }
                .font(.subheadline)
                .buttonStyle(.borderless)
            case .card:
                VStack(spacing: CardStack.spacing) {
                    buttons.buttonStyle(FardeskButtonStyle(role: .secondary))
                }
            }
        }
    }

    private var buttons: some View {
        ForEach(ways, id: \.self) { way in
            Button { act(way) } label: { label(way) }
            .disabled(way == .reporting || way == .kept)
            .reportGuard(way)
            .accessibilityIdentifier(way.identifier)
        }
    }

    /// Inline: small words in a line. On a card: the label of every card button, which wraps and is never cut.
    @ViewBuilder
    private func label(_ way: FailureWay) -> some View {
        switch look {
        case .inline: Label(way.title, systemImage: way.symbol).lineLimit(1)
        case .card: ChoiceLabel(text: way.title, isBusy: false, symbol: way.symbol)
        }
    }

    private func act(_ way: FailureWay) {
        if way == .tryAgain { beforeTryAgain() }
        if let chat = model.act(way, on: failure) { coordinator.selection = chat }
    }
}

private extension View {
    /// A report and Fix it act on a real computer: off in the demo like every session action. Try again stays (it repeats what
    /// the demo itself did).
    @ViewBuilder func reportGuard(_ way: FailureWay) -> some View {
        if way.isReport || way == .fixIt { self.disabledInDemo(.sessionActions) } else { self }
    }
}
