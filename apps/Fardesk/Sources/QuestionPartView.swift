import FardeskModels
import FardeskStore
import SwiftUI

/// One question of a card: header, question, the options with description and preview as Claude Code shows them, then
/// (on a machine with "question-notes") "Other..." for an own answer and a collapsed "Add notes".
struct QuestionPartView: View {
    @Binding var chosen: QuestionAnswers
    let index: Int
    @State private var notesOpen = false

    private var offersExtras: Bool { chosen.support.offersOwnAnswerAndNotes }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            QuestionDetailsView(details: QuestionDetails(part: chosen.parts[index])) { option in optionButton(option) }
            if offersExtras && !chosen.isFreeText(index) { ownAnswerButton }
            if chosen.showsOwnText(index) { ownText }
            if offersExtras { notes }
        }
    }

    private func optionButton(_ option: String) -> some View {
        let isPicked = chosen.isPicked(option, in: index)
        return Button { chosen.toggle(option, in: index) } label: { ChoiceRow(text: option, isPicked: isPicked) }
            .buttonStyle(isPicked ? .fardeskPrimary : .fardeskSecondary)
            .accessibilityAddTraits(isPicked ? .isSelected : [])
    }

    private var ownAnswerButton: some View {
        let isPicked = chosen.isOwnChosen(index)
        return Button { chosen.toggleOwn(in: index) } label: { ChoiceRow(text: "Other...", isPicked: isPicked) }
            .buttonStyle(isPicked ? .fardeskPrimary : .fardeskSecondary)
            .accessibilityAddTraits(isPicked ? .isSelected : [])
            .accessibilityIdentifier("question-other-\(index)")
    }

    private var ownText: some View {
        TextField("Your answer", text: Binding(get: { chosen.text(of: index) }, set: { chosen.setText($0, of: index) }), axis: .vertical)
            .textFieldStyle(.roundedBorder)
            .accessibilityIdentifier("question-own-text-\(index)")
    }

    @ViewBuilder
    private var notes: some View {
        if notesOpen || !chosen.note(of: index).isEmpty {
            TextField("Notes on your choice", text: Binding(get: { chosen.note(of: index) }, set: { chosen.setNote($0, of: index) }), axis: .vertical)
                .textFieldStyle(.roundedBorder)
                .accessibilityIdentifier("question-notes-\(index)")
        } else {
            Button("Add notes") { notesOpen = true }
                .font(.body)
                .accessibilityIdentifier("question-add-notes-\(index)")
        }
    }
}

/// An option button's words, with a check mark when it is picked.
struct ChoiceRow: View {
    let text: String
    let isPicked: Bool

    var body: some View {
        HStack {
            Text(text)
            Spacer(minLength: 0)
            if isPicked { Image(systemName: "checkmark") }
        }
    }
}
