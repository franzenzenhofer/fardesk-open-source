import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

struct QuestionAnswersTests {
    private let format = QuestionPart(text: "Format?", options: ["PNG", "JPEG"], multiSelect: false)
    private let keep = QuestionPart(text: "Keep?", options: ["Layers", "Metadata", "Colour profile"], multiSelect: true)
    private let note = QuestionPart(text: "Any note?", options: [], multiSelect: false)

    private func question(_ parts: [QuestionPart]?) throws -> QuestionActivity {
        var fields = #"{"id":"a","ts":"2027-01-15T08:00:00.000Z","kind":"question","requestId":"r","text":"Format?","options":["PNG","JPEG"],"state":"pending""#
        if let parts { fields += #","questions":\#(String(decoding: try JSONEncoder().encode(parts), as: UTF8.self))"# }
        let activity = try FardeskJSON.makeDecoder().decode(Activity.self, from: Data((fields + "}").utf8))
        guard case .question(let found) = activity else { throw DecodeProblem.notAQuestion }
        return found
    }

    private enum DecodeProblem: Error { case notAQuestion }

    @Test func severalQuestionsNeedAnAnswerEach() {
        var chosen = QuestionAnswers(parts: [format, keep])
        #expect(!chosen.isComplete)
        chosen.toggle("PNG", in: 0)
        #expect(!chosen.isComplete)
        chosen.toggle("Metadata", in: 1)
        #expect(chosen.isComplete && chosen.answers == ["PNG", "Metadata"] && chosen.firstAnswer == "PNG")
    }

    @Test func singleSelectReplacesAndTheSameTapClears() {
        var chosen = QuestionAnswers(parts: [format])
        chosen.toggle("PNG", in: 0)
        chosen.toggle("JPEG", in: 0)
        #expect(chosen.answers == ["JPEG"] && !chosen.isPicked("PNG", in: 0))
        chosen.toggle("JPEG", in: 0)
        #expect(chosen.answers == [""] && !chosen.isComplete)
    }

    @Test func multiSelectJoinsTheLabelsWithCommaSpaceInOptionOrder() {
        var chosen = QuestionAnswers(parts: [keep])
        chosen.toggle("Metadata", in: 0)
        chosen.toggle("Layers", in: 0)
        #expect(chosen.answers == ["Layers, Metadata"])
        chosen.toggle("Layers", in: 0)
        #expect(chosen.answers == ["Metadata"])
    }

    @Test func aQuestionWithoutOptionsTakesTrimmedText() {
        var chosen = QuestionAnswers(parts: [format, note])
        chosen.toggle("PNG", in: 0)
        chosen.setText("   ", of: 1)
        #expect(chosen.isFreeText(1) && !chosen.isComplete)
        chosen.setText(" use the old logo \n", of: 1)
        #expect(chosen.isComplete && chosen.answers == ["PNG", "use the old logo"])
    }

    @Test func theCardShowsPartsOnlyForSeveralQuestionsOrMultiSelectOnAMachineWithTheFeature() throws {
        #expect(QuestionAnswers(question: try question([format, keep]), support: .parts)?.parts == [format, keep])
        #expect(QuestionAnswers(question: try question([keep]), support: .parts) != nil)
        #expect(QuestionAnswers(question: try question([format]), support: .parts) == nil)
        #expect(QuestionAnswers(question: try question([format, keep]), support: .plain) == nil)
        #expect(QuestionAnswers(question: try question(nil), support: .parts) == nil)
    }
}
