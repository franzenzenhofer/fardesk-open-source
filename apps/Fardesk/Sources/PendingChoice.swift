import FardeskModels
import FardeskStore
import SwiftUI

/// What a card shows between the tap and the computer's answer: the tapped choice, every button off, one haptic tap.
/// The model call returns false when the computer refused (and writes the reason into the chat), which frees the card again.
struct PendingChoice: Equatable {
    private(set) var key: String?
    private(set) var taps = 0

    var isBusy: Bool { key != nil }

    func isChosen(_ choice: String) -> Bool { key == choice }

    func title(_ choice: String, idle: String, busy: String) -> String { isChosen(choice) ? busy : idle }

    fileprivate mutating func begin(_ choice: String) {
        key = choice
        taps += 1
    }

    fileprivate mutating func release() { key = nil }
}

extension Binding where Value == PendingChoice {
    /// Marks `choice` at once, then awaits the call; a refusal (false) puts the buttons back.
    @MainActor
    func run(_ choice: String, _ call: @escaping @MainActor () async -> Bool) {
        guard !wrappedValue.isBusy else { return }
        wrappedValue.begin(choice)
        Task {
            let accepted = await call()
            Haptics.play(StateTick.tick(for: .cardAnswered(accepted: accepted)))
            // An accepted answer makes the card go away with the next feed update. A card that is still here after
            // `PendingChoice.patience` works again, so no card can stay locked.
            if accepted { try? await Task.sleep(for: PendingChoice.patience) }
            wrappedValue.release()
        }
    }
}

extension PendingChoice {
    static let patience: Duration = .seconds(8)
}

extension View {
    /// Every button inside is off while a choice is pending, and the tap gives a haptic.
    func pendingChoice(_ gate: PendingChoice) -> some View {
        disabled(gate.isBusy).haptic(Haptics.actionChosen, trigger: gate.taps)
    }
}

/// The label of every card button: its words (with a symbol where the way on has one), a progress mark beside them while
/// its choice is the pending one. Words that do not fit in one line wrap to the next and the button grows: a label is
/// never cut ("Report to the Coordina..." at 320 pt, 2026-12-02). Wrapping, not shrinking: every button of a card keeps
/// one size of words, and large Dynamic Type sizes need the second line anyway.
struct ChoiceLabel: View {
    let text: String
    let isBusy: Bool
    var symbol: String?

    var body: some View {
        SpinnerBeside(isBusy: isBusy, size: .small, spacing: 8, edge: .trailing) {
            if let symbol { Label(text, systemImage: symbol) } else { Text(text) }
        }
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity)
    }
}
