import FardeskModels
import FardeskStore
import SwiftUI

/// A request that asks several questions, a multi-select one, or (on a machine with "question-notes") any question:
/// every question with its options, an own answer and notes; "Send answers" sends all, "Chat about this" puts the cursor
/// in the composer to talk first. In the one card frame (`CardFrame`).
struct QuestionPartsCard: View {
    @Environment(AppModel.self) private var model
    let question: QuestionActivity
    let ref: SessionRef
    @State private var chosen: QuestionAnswers
    @State private var gate = PendingChoice()

    init(question: QuestionActivity, ref: SessionRef, chosen: QuestionAnswers) {
        self.question = question
        self.ref = ref
        _chosen = State(initialValue: chosen)
    }

    var body: some View {
        CardFrame(face: .question(question, answers: chosen), ref: ref, gate: gate, perform: { _ in send() }) {
            VStack(alignment: .leading, spacing: 16) {
                ForEach(chosen.parts.indices, id: \.self) { index in
                    QuestionPartView(chosen: $chosen, index: index)
                }
            }
        }
    }

    private func send() {
        let answers = chosen
        $gate.send(.sendAnswers) { await model.answer(answers, requestID: question.requestId, in: ref) }
    }
}
