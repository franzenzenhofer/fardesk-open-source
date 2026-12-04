import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

struct QuestionDetailsTests {
    private func numbered(_ count: Int) -> String {
        (1...count).map { "line \($0)" }.joined(separator: "\n")
    }

    private func part(_ details: [OptionDetail]?, header: String? = nil) -> QuestionPart {
        QuestionPart(text: "Send?", options: ["SEND", "Do not send"], multiSelect: false, header: header, optionDetails: details)
    }

    @Test func theEmailPreviewIsShownOnceInFullAboveTheButtons() throws {
        guard case .question(let question) = try Fixtures.activity("questionWithPreview") else {
            Issue.record("not a question")
            return
        }
        let details = QuestionDetails(question: question)
        #expect(details.header == "Send")
        #expect(details.sharedPreview?.text.hasPrefix("To: someone@example.com") == true)
        #expect(details.sharedPreview?.shown(.full) == details.sharedPreview?.text)
        #expect(details.options.map(\.preview) == [nil, nil])
        #expect(details.options.first?.description == "Sends the email as shown.")
        #expect(details.hasDetails)
    }

    @Test func severalPreviewsStayUnderTheirOptions() {
        let details = QuestionDetails(part: part([
            OptionDetail(label: "SEND", preview: "a"),
            OptionDetail(label: "Do not send", preview: "b"),
        ]))
        #expect(details.sharedPreview == nil)
        #expect(details.options.map { $0.preview?.text } == ["a", "b"])
    }

    @Test func aQuestionWithoutDetailsLooksAsBefore() {
        let plain = QuestionDetails(part: part(nil))
        #expect(!plain.hasDetails && plain.sharedPreview == nil && plain.header == nil)
        #expect(plain.options.map(\.label) == ["SEND", "Do not send"])
        #expect(plain.options.allSatisfy { $0.description == nil && $0.preview == nil })
        let blank = QuestionDetails(part: part([OptionDetail(label: "SEND", description: "  ", preview: "\n")], header: ""))
        #expect(!blank.hasDetails)
    }

    @Test func detailsAreMatchedByLabelNotPosition() {
        let details = QuestionDetails(part: part([OptionDetail(label: "Do not send", description: "Keeps the draft.")]))
        #expect(details.options.map(\.description) == [nil, "Keeps the draft."])
    }

    @Test func aQuestionActivityWithoutQuestionsFallsBackToItsTextAndOptions() throws {
        let json = #"{"id":"a","ts":"2027-01-15T08:00:00.000Z","kind":"question","requestId":"r","text":"Format?","options":["PNG","JPEG"],"state":"pending"}"#
        guard case .question(let question) = try FardeskJSON.makeDecoder().decode(Activity.self, from: Data(json.utf8)) else {
            Issue.record("not a question")
            return
        }
        let details = QuestionDetails(question: question)
        #expect(details.text == "Format?" && details.options.map(\.label) == ["PNG", "JPEG"] && !details.hasDetails)
    }

    @Test func theCollapsedFormIsEightLinesAndTheRestIsCounted() {
        let long = QuestionDetails.Preview(numbered(30))
        #expect(long.isCollapsible && long.needsScrolling)
        #expect(long.shown(.collapsed).split(separator: "\n").count == 8)
        #expect(long.hiddenLineCount(.collapsed) == 22)
        #expect(long.shown(.full) == numbered(30) && long.hiddenLineCount(.full) == 0)
    }

    @Test func aShortPreviewIsNeverCollapsedOrScrolled() {
        let short = QuestionDetails.Preview(numbered(8))
        #expect(!short.isCollapsible && !short.needsScrolling)
        #expect(short.shown(.collapsed) == numbered(8) && short.hiddenLineCount(.collapsed) == 0)
    }

    @Test func aHandedOffQuestionCarriesItsDetails() throws {
        guard case .question(let question) = try Fixtures.activity("questionWithPreview") else {
            Issue.record("not a question")
            return
        }
        let handed = try Fixtures.decode(
            Activity.self, "Activity", "questionWithPreview", overriding: ["state": "terminal", "typable": true]
        )
        #expect(TerminalRequestPresentation(handed)?.details?.sharedPreview != nil)
        #expect(question.state == .pending)
    }
}
