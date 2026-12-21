import FardeskModels
import FardeskStore
import SwiftUI

/// The one Fix it control of every entry point that has no card of its own (#551): the button until it is tapped, then
/// the repair's progress and result in its place. A second tap on any screen shows the same repair (#567).
struct RepairButton: View {
    enum Look {
        /// Small borderless words in a line, beside a status line.
        case inline
        /// A full-width button, on an empty state or a sheet.
        case full
    }

    @Environment(AppModel.self) private var model
    let target: RepairTarget
    var failure: FailureContext?
    var look = Look.inline

    var body: some View {
        if model.repairRun(for: target) != nil {
            RepairStatusView(target: target)
        } else {
            button.disabledInDemo(.sessionActions)
        }
    }

    @ViewBuilder private var button: some View {
        let tap = { model.repair(target, failure: failure) }
        switch look {
        case .inline:
            Button(action: tap) { Label(CardWords.fixIt, systemImage: FailureWay.fixIt.symbol).lineLimit(1) }
                .font(.subheadline)
                .buttonStyle(.borderless)
                .accessibilityIdentifier("repair-fix-it")
        case .full:
            Button(action: tap) { ChoiceLabel(text: CardWords.fixIt, isBusy: false, symbol: FailureWay.fixIt.symbol) }
                .buttonStyle(FardeskButtonStyle(role: .secondary))
                .accessibilityIdentifier("repair-fix-it")
        }
    }
}

/// The repair of a chat inside that chat, under its cards: from the Actions menu and from a card in the chat alike.
struct ChatRepairRow: View {
    let ref: SessionRef

    var body: some View {
        RepairStatusView(target: .chat(ref))
    }
}

/// The progress and result of one Fix it, where it was tapped (#566): Checking, Repairing, Verifying, Needs your
/// decision (the helper's own request card, answered here, #564), Waiting for a connection (#568), Fixed or Still
/// blocked. It never opens another screen by itself; the helper's chat opens only on "Open the helper chat".
struct RepairStatusView: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    let target: RepairTarget

    var body: some View {
        if let run = model.repairRun(for: target) {
            let shown = RepairPresentation(run)
            VStack(alignment: .leading, spacing: 8) {
                line(shown)
                if let helper = shown.decisionIn {
                    PendingRequestCards(ref: helper, requests: FeedRequests(model.feeds.feed(for: helper)))
                }
                controls(shown, run: run)
            }
            .accessibilityIdentifier("repair-status")
            .animation(Motion.state, value: shown)
        }
    }

    private func line(_ shown: RepairPresentation) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Group {
                if shown.isBusy {
                    Spinner(size: .small)
                } else {
                    Image(systemName: Self.symbol(shown.tone))
                }
            }
            .foregroundStyle(StateColor.color(Self.tone(shown.tone)))
            Text(shown.line).font(.subheadline).foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("repair-line")
    }

    private func controls(_ shown: RepairPresentation, run: RepairRun) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 16) { buttons(shown, run: run) }
            VStack(alignment: .leading, spacing: 8) { buttons(shown, run: run) }
        }
        .font(.subheadline)
        .buttonStyle(.borderless)
    }

    private func buttons(_ shown: RepairPresentation, run: RepairRun) -> some View {
        ForEach(shown.controls, id: \.self) { control in
            Button(control.title) { act(control, run: run) }
                .accessibilityIdentifier(control.identifier)
        }
    }

    private func act(_ control: RepairPresentation.Control, run: RepairRun) {
        switch control {
        case .cancel: model.cancelRepair(target)
        case .dismiss: model.dismissRepair(target)
        case .again:
            model.dismissRepair(target)
            model.repair(target, failure: run.failure)
        case .openHelper:
            if let helper = run.phase.helper ?? run.lastHelper { coordinator.selection = helper }
        }
    }

    private static func symbol(_ tone: RepairPresentation.Tone) -> String {
        switch tone {
        case .working: "clock"
        case .decision: "questionmark.circle.fill"
        case .fixed: "checkmark.circle.fill"
        case .blocked: "xmark.circle.fill"
        }
    }

    private static func tone(_ tone: RepairPresentation.Tone) -> StateTone {
        switch tone {
        case .working: .inactive
        case .decision: .needsYou
        case .fixed: .ok
        case .blocked: .broken
        }
    }
}
