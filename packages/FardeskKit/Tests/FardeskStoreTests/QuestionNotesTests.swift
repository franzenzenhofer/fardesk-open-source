import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The own answer ("Other"), the notes and the requests they produce, against the daemon's golden fixtures.
struct QuestionNotesTests {
    private let format = QuestionPart(text: "Format?", options: ["PNG", "WebP"], multiSelect: false)
    private let keep = QuestionPart(text: "Keep?", options: ["Layers", "Metadata"], multiSelect: true)

    /// The request as the wire carries it, and the fixture's JSON, as plain objects (null stays null).
    private func wire(_ request: AnswerRequest) throws -> NSDictionary {
        let object = try JSONSerialization.jsonObject(with: FardeskJSON.makeEncoder().encode(request))
        return try #require(object as? NSDictionary)
    }

    private func fixture(_ name: String) throws -> NSDictionary {
        let object = try JSONSerialization.jsonObject(with: Fixtures.data("AnswerRequest", name))
        return try #require(object as? NSDictionary)
    }

    private func notesCard(_ parts: [QuestionPart]) -> QuestionAnswers { QuestionAnswers(parts: parts, support: .partsAndNotes) }

    @Test func aSingleChoiceSendsExactlyTheOldBody() throws {
        var chosen = notesCard([format])
        chosen.toggle("PNG", in: 0)
        #expect(try wire(chosen.request) == fixture("option"))
    }

    @Test func anOwnTextReplacesThePickOfASingleSelect() throws {
        var chosen = notesCard([format])
        chosen.toggle("PNG", in: 0)
        chosen.toggleOwn(in: 0)
        #expect(!chosen.isPicked("PNG", in: 0) && chosen.showsOwnText(0) && !chosen.isComplete, "an empty own text is no answer")
        chosen.setText("  WebP with alpha \n", of: 0)
        #expect(chosen.isComplete && chosen.answers == ["WebP with alpha"])
        #expect(try wire(chosen.request) == fixture("ownText"))
        chosen.toggle("PNG", in: 0)
        #expect(!chosen.isOwnChosen(0) && chosen.answers == ["PNG"], "picking an option drops Other")
    }

    @Test func anOwnTextJoinsThePickedLabelsOfAMultiSelect() throws {
        var chosen = notesCard([format, keep])
        chosen.toggle("PNG", in: 0)
        chosen.toggle("Layers", in: 1)
        chosen.toggleOwn(in: 1)
        chosen.setText("Only the visible ones", of: 1)
        chosen.setNote("Hidden layers stay out", of: 1)
        #expect(chosen.isPicked("Layers", in: 1), "Other keeps the picked labels in a multi-select")
        #expect(try wire(chosen.request) == fixture("ownTextInMultiSelect"))
        chosen.toggleOwn(in: 1)
        #expect(chosen.answers == ["PNG", "Layers"], "Other off again: the own text is not sent")
    }

    @Test func aMultiSelectWithOnlyAnOwnTextIsAnswered() {
        var chosen = notesCard([keep])
        chosen.toggleOwn(in: 0)
        #expect(!chosen.isComplete)
        chosen.setText("Nothing", of: 0)
        #expect(chosen.answers == ["Nothing"] && chosen.isComplete)
    }

    @Test func notesAreOnePerQuestionWithNullWhereThereIsNone() throws {
        var chosen = notesCard([format, keep])
        #expect(chosen.notes == nil, "no note anywhere: the field is absent")
        chosen.toggle("PNG", in: 0)
        chosen.toggle("Layers", in: 1)
        chosen.setNote(" Lossless please ", of: 0)
        chosen.setNote("   ", of: 1)
        #expect(chosen.notes == ["Lossless please", nil])
        #expect(try wire(chosen.request) == fixture("notes"))
    }

    @Test func severalQuestionsKeepTheOldBodyWhenThereAreNoNotes() throws {
        var chosen = notesCard([format, keep])
        chosen.toggle("PNG", in: 0)
        chosen.toggle("Layers", in: 1)
        chosen.toggle("Metadata", in: 1)
        #expect(try wire(chosen.request) == fixture("several"))
    }

    @Test func aSingleQuestionWithANoteSendsAnswersSoTheNoteHasAPlace() throws {
        var chosen = notesCard([format])
        chosen.toggle("PNG", in: 0)
        chosen.setNote("Lossless please", of: 0)
        #expect(chosen.request == AnswerRequest(option: "PNG", answers: ["PNG"], notes: ["Lossless please"]))
    }

    @Test func aMachineWithoutQuestionNotesIgnoresOwnAnswerAndNotes() {
        var chosen = QuestionAnswers(parts: [format, keep], support: .parts)
        chosen.toggle("PNG", in: 0)
        chosen.toggleOwn(in: 0)
        chosen.setNote("ignored", of: 0)
        #expect(chosen.answers == ["PNG", ""] && chosen.notes == nil && !chosen.isOwnChosen(0))
    }

    @Test func aFreeTextQuestionNeverOffersOther() {
        var chosen = notesCard([QuestionPart(text: "Any note?", options: [], multiSelect: false)])
        chosen.toggleOwn(in: 0)
        #expect(chosen.showsOwnText(0) && !chosen.isOwnChosen(0))
    }

    @Test func oneCardCoversASingleSelectQuestionOnlyOnAMachineWithQuestionNotes() throws {
        let question = try Self.pendingQuestion(parts: [format])
        #expect(QuestionAnswers(question: question, support: .partsAndNotes)?.parts == [format])
        #expect(QuestionAnswers(question: question, support: .parts) == nil, "a tap on an option answers as before")
        #expect(QuestionAnswers(question: question, support: .plain) == nil)
    }

    @Test func anAnsweredQuestionNamesItsAnswerInTheFeed() throws {
        let answered = try Fixtures.decode(Activity.self, "Activity", "questionChat")
        guard case .question(let question) = answered else { Issue.record("not a question"); return }
        #expect(question.answer == "Chat about this")
        #expect(ResolvedRequestPresentation(question: question).text == "Pick a colour space. (answered: Chat about this)")
    }

    static func pendingQuestion(parts: [QuestionPart]) throws -> QuestionActivity {
        let encoded = String(decoding: try JSONEncoder().encode(parts), as: UTF8.self)
        let json = #"{"id":"a","ts":"2027-01-15T08:00:00.000Z","kind":"question","requestId":"r","text":"Format?","options":["PNG","WebP"],"state":"pending","questions":\#(encoded)}"#
        guard case .question(let found) = try FardeskJSON.makeDecoder().decode(Activity.self, from: Data(json.utf8)) else {
            throw NotAQuestion()
        }
        return found
    }

    struct NotAQuestion: Error {}
}
