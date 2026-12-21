import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The demo's one pending question has the shape of a real two-step question dialog, and the card's actions work on it.
@MainActor
struct DemoQuestionTests {
    /// The invented post the first step asks about: 14 lines with blank lines, a dash list, a URL and typographic quotes.
    private static let post = [
        "New: fairer rate limits for the gateway",
        "",
        "Starting today the limit counts per API key, not per IP.",
        "Every key gets 100 requests per minute, so one busy",
        "office no longer slows down its neighbours.",
        "",
        "What changes for you:",
        "- Requests without a key still fall back to the IP.",
        "- Over the limit you get \u{201C}429 Too Many Requests\u{201D}.",
        "- The \u{201C}Retry-After\u{201D} header says when to try again.",
        "- Nothing to do if your client already sends a key.",
        "",
        "Details and examples: https://example.com/blog/rate-limits",
        "Questions? Just reply to this post.",
    ].joined(separator: "\n")

    private func demoModel() throws -> AppModel { AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20))) }

    private func openGateway(_ model: AppModel) async throws -> (ref: SessionRef, question: QuestionActivity) {
        await model.start()
        let machine = try #require(model.state.machines.first { $0.sessions.contains { $0.cwd.hasSuffix("api-gateway") } })
        let found = try #require(machine.sessions.first { $0.cwd.hasSuffix("api-gateway") })
        let ref = SessionRef(machineID: machine.id, sessionID: found.id)
        await model.openSession(ref)
        guard case .question(let question) = try #require(model.feeds.feed(for: ref).pendingRequests.last) else { throw NotAQuestion() }
        return (ref, question)
    }

    private struct NotAQuestion: Error {}

    @Test func theDemoQuestionHasTwoStepsAndTheWholePostAsPreview() async throws {
        let model = try demoModel()
        defer { model.endDemo() }
        let (ref, question) = try await openGateway(model)
        #expect(model.questionSupport(on: ref.machineID) == .partsAndNotes)
        let chosen = try #require(QuestionAnswers(question: question, support: model.questionSupport(on: ref.machineID)))
        #expect(chosen.parts.map(\.header) == ["Approve", "Channels"])
        #expect(chosen.parts.map(\.multiSelect) == [false, true])

        let approve = QuestionDetails(part: chosen.parts[0])
        let preview = try #require(approve.sharedPreview)
        #expect(preview.text == Self.post)
        #expect(preview.lines.count == 14)
        #expect(preview.shown(.full) == Self.post, "nothing is cut when the preview is shown in full")
        #expect(approve.options.map(\.label) == ["Send", "Do not send / change"])

        let channels = QuestionDetails(part: chosen.parts[1])
        #expect(channels.options.map(\.label) == ["Blog", "Newsletter", "Status page"])
        #expect(channels.options.allSatisfy { $0.description != nil })
    }

    @Test func answeringWithAnOwnTextAndNotesClosesTheQuestionWithItsAnswer() async throws {
        let model = try demoModel()
        defer { model.endDemo() }
        let (ref, question) = try await openGateway(model)
        var chosen = try #require(QuestionAnswers(question: question, support: .partsAndNotes))
        chosen.toggle("Send", in: 0)
        chosen.setNote("after lunch", of: 0)
        chosen.toggle("Blog", in: 1)
        chosen.toggleOwn(in: 1)
        chosen.setText("Partner mail", of: 1)
        #expect(await model.answer(chosen, requestID: question.requestId, in: ref))
        #expect(model.feeds.feed(for: ref).pendingRequests.isEmpty, "the card leaves at once")
    }

    @Test func chatAboutThisClosesTheQuestionAndAClosedOneIsRefusedAndTheCardComesBack() async throws {
        let model = try demoModel()
        defer { model.endDemo() }
        let (ref, question) = try await openGateway(model)
        #expect(await model.chatAboutQuestion(requestID: question.requestId, message: "what does it cost?", in: ref))
        #expect(model.feeds.feed(for: ref).pendingRequests.isEmpty)
        let again = await model.chatAboutQuestion(requestID: question.requestId, message: nil, in: ref)
        #expect(!again, "the demo refuses a question that is already answered, like a daemon answers 409")
    }
}
