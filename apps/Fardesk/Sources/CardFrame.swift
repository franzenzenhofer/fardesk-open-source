import FardeskModels
import FardeskStore
import SwiftUI

/// The one frame of every card that waits for the owner (owner, 2026-12-02: "DRY code! DRY UI!"): a permission, a plan,
/// a question, a dialog, a request at the computer, the "needs you" card and a failed start. The title line (one symbol
/// and title in the colour of the card's state, the where line under it), the card's own content, its notes, then its
/// buttons. Everything but the content comes from `CardFace`: the frame never decides a word, an order or a look.
struct CardFrame<Trailing: View, Content: View>: View {
    let face: CardFace
    let ref: SessionRef
    var gate = PendingChoice()
    /// What a tap on one of the card's answers does; the ways on (Load again, Chat about this, Fix it) act by themselves.
    var perform: (CardButton.Kind) -> Void = { _ in }
    /// The computer's failure behind a failed start: its report stands just above Close.
    var report: FailureContext?
    @ViewBuilder let trailing: Trailing
    @ViewBuilder let content: Content

    var body: some View {
        let tone = StateColor.color(face.header.tone)
        VStack(alignment: .leading, spacing: CardStack.spacing) {
            HStack(alignment: .top, spacing: CardStack.spacing) {
                Image(systemName: face.header.symbol).font(.title3).foregroundStyle(tone)
                VStack(alignment: .leading, spacing: 2) {
                    Text(face.header.title).font(.headline).foregroundStyle(tone)
                    if let subtitle = face.header.subtitle { Text(subtitle).font(.body).foregroundStyle(.secondary) }
                }
                Spacer(minLength: 0)
                trailing
            }
            content
            ForEach(face.notes, id: \.self) { Text($0).font(.footnote).foregroundStyle(.secondary) }
            CardStack(rows: face.rows, ref: ref, gate: gate, report: report, perform: perform)
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.regularMaterial, in: .rect(cornerRadius: 20))
        .pendingChoice(gate)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(face.identifier)
    }
}

extension CardFrame where Trailing == EmptyView {
    init(
        face: CardFace, ref: SessionRef, gate: PendingChoice = PendingChoice(), report: FailureContext? = nil,
        perform: @escaping (CardButton.Kind) -> Void = { _ in }, @ViewBuilder content: () -> Content
    ) {
        self.init(face: face, ref: ref, gate: gate, perform: perform, report: report, trailing: { EmptyView() }, content: content)
    }
}

/// The buttons of a card, drawn from `CardFace.rows` alone (order, looks and words are decided in the package): each a
/// full-width button in its own row, Deny and Allow side by side. Also the ways on of a chat that is not there.
struct CardStack: View {
    static let spacing: CGFloat = 12
    @Environment(AppModel.self) private var model
    let rows: [[CardButton]]
    let ref: SessionRef
    var gate = PendingChoice()
    var report: FailureContext?
    let perform: (CardButton.Kind) -> Void

    var body: some View {
        VStack(spacing: Self.spacing) {
            ForEach(rows.indices, id: \.self) { index in
                HStack(spacing: Self.spacing) {
                    ForEach(rows[index]) { button($0) }
                }
            }
        }
        .controlSize(.large)
    }

    @ViewBuilder
    private func button(_ button: CardButton) -> some View {
        switch button.kind {
        case .fixIt:
            FixItButton(ref: ref, button: button)
        case .dismiss:
            DismissWaitButton(ref: ref, button: button)
        case .loadAgain:
            // A tap shows a progress mark at once, even when the load is quick or changes nothing on screen.
            BusyChoiceButton(title: button.title, feedback: Haptics.lightActionChosen) { await model.openSession(ref) }
                .accessibilityIdentifier(button.identifier)
        case .report:
            if let report { FailureWaysView(failure: report, look: .card, showsTryAgain: false) }
        case _ where button.focusesComposer:
            FocusComposerButton(title: button.title, identifier: button.identifier, ref: ref, requestID: button.requestID)
        default:
            let busy = button.kind.pendingKeys.contains(where: gate.isChosen)
            CardChoiceButton(text: busy ? button.busyTitle ?? button.title : button.title, isBusy: busy, role: FardeskButtonRole(button.role)) {
                perform(button.kind)
            }
            .disabled(!button.isEnabled)
            .accessibilityIdentifier(button.identifier)
        }
    }
}

extension FardeskButtonRole {
    init(_ role: CardButton.Role) {
        switch role {
        case .primary: self = .primary
        case .secondary: self = .secondary
        case .destructive: self = .destructive
        }
    }
}

/// One button of a card: its words, a progress mark while its choice is the pending one, full width.
struct CardChoiceButton: View {
    let text: String
    let isBusy: Bool
    var role = FardeskButtonRole.secondary
    let action: () -> Void

    var body: some View {
        Button(action: action) { ChoiceLabel(text: text, isBusy: isBusy) }
            .buttonStyle(FardeskButtonStyle(role: role))
    }
}

extension Binding where Value == PendingChoice {
    /// Sends one answer of a card: marked at once under its key, the app lock asked for its kind, then `call`.
    @MainActor
    func send(_ kind: CardButton.Kind, _ call: @escaping @MainActor () async -> Bool) {
        guard let key = kind.pendingKeys.first, let lock = kind.lock else { return }
        run(key) {
            guard await BiometricGate.confirm(lock) else { return false }
            return await call()
        }
    }

    /// Sends an answer the computer takes as it is (Allow, Deny, an option, a plan's choice, a dialog's choice).
    @MainActor
    func send(_ kind: CardButton.Kind, requestID: String, in ref: SessionRef, model: AppModel) {
        send(kind) { await model.answerCard(kind, requestID: requestID, in: ref) }
    }
}

/// Where a card's own-answer choice sends the owner: the normal composer (`OwnAnswer`). One counter the composer
/// watches; every card that offers it asks here.
@MainActor
@Observable
final class ComposerFocus {
    private(set) var requests = 0

    func request() { requests += 1 }
}

/// "Chat about this" and "Tell Claude what to change": it puts the cursor in the composer, where the owner types, and
/// binds the card's request id as the chosen target, so the typed answer goes to exactly this card, not whichever is first.
struct FocusComposerButton: View {
    @Environment(ComposerFocus.self) private var focus: ComposerFocus?
    @Environment(AppModel.self) private var model
    let title: String
    let identifier: String
    let ref: SessionRef
    let requestID: String?

    var body: some View {
        Button {
            model.feeds.chooseCard(requestID: requestID, for: ref)
            focus?.request()
        } label: { ChoiceLabel(text: title, isBusy: false) }
            .buttonStyle(.fardeskSecondary)
            .accessibilityIdentifier(identifier)
    }
}
