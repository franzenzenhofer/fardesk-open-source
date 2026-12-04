@testable import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// "Question notes" end to end: a real AskUserQuestion hook request on a real daemon, answered from the model's own
/// types (own text, notes, chat), and what the hook hands back to Claude.
struct QuestionNotesDaemonTests {
    private static let drink = QuestionPart(
        text: "Which drink?", options: ["Tea", "Coffee"], multiSelect: false, header: "Drink",
        optionDetails: [OptionDetail(label: "Tea", description: "A proper cuppa.", preview: "Earl Grey\nhot"), OptionDetail(label: "Coffee")]
    )
    private static let extras = QuestionPart(text: "Extras?", options: ["Sugar", "Milk"], multiSelect: true, header: "Extras")

    private let session = SeedSession.hookSessionID

    /// The shipped AskUserQuestion payload with two questions instead of one.
    private func payload(in daemon: TestDaemon) throws -> URL {
        let source = RepoPaths.fixtures.appending(path: "hooks/PermissionRequest-askuserquestion.json")
        var object = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: source)) as? [String: Any])
        var input = try #require(object["tool_input"] as? [String: Any])
        input["questions"] = [
            ["question": "Which drink?", "header": "Drink", "multiSelect": false,
             "options": [["label": "Tea", "description": "A proper cuppa.", "preview": "Earl Grey\nhot"], ["label": "Coffee"]]],
            ["question": "Extras?", "header": "Extras", "multiSelect": true, "options": [["label": "Sugar"], ["label": "Milk"]]],
        ]
        object["tool_input"] = input
        let url = daemon.root.appending(path: "two-questions-hook.json")
        try JSONSerialization.data(withJSONObject: object).write(to: url)
        return url
    }

    private func pendingQuestion(_ api: FardeskAPI) async throws -> QuestionActivity {
        let deadline = ContinuousClock.now + .seconds(10)
        while ContinuousClock.now < deadline {
            let page = try await api.activity(sessionID: session, before: nil, limit: nil)
            let pending = page.items.compactMap { item -> QuestionActivity? in
                if case .question(let question) = item, question.state == .pending { return question }
                return nil
            }
            if let found = pending.last { return found }
            try await Task.sleep(for: .milliseconds(50))
        }
        throw PendingTimeout()
    }

    private struct PendingTimeout: Error {}

    private func decision(of hook: RunningProcess) async throws -> [String: Any] {
        let output = await hook.result().output
        let root = try #require(JSONSerialization.jsonObject(with: Data(output.utf8)) as? [String: Any])
        let specific = try #require(root["hookSpecificOutput"] as? [String: Any])
        return try #require(specific["decision"] as? [String: Any])
    }

    @Test func aMachineWithTheFeatureAcceptsAnOwnTextAndNotesFromTheModelAndTellsClaude() async throws {
        try await TestDaemon.with { daemon in
            let api = daemon.api()
            #expect(try await api.machine().supports(.questionNotes))
            let hook = try daemon.fireHook(payload: payload(in: daemon))
            let question = try await pendingQuestion(api)
            #expect(question.questions?.map(\.header) == ["Drink", "Extras"])
            var chosen = try #require(QuestionAnswers(question: question, support: .partsAndNotes))
            chosen.toggle("Tea", in: 0)
            chosen.setNote("extra hot", of: 0)
            chosen.toggle("Milk", in: 1)
            chosen.toggleOwn(in: 1)
            chosen.setText("oat drink", of: 1)
            try await api.answer(sessionID: session, requestID: question.requestId, request: chosen.request)

            let input = try #require(try await decision(of: hook)["updatedInput"] as? [String: Any])
            #expect(input["answers"] as? [String: String] == ["Which drink?": "Tea", "Extras?": "Milk, oat drink"])
            let annotations = try #require(input["annotations"] as? [String: [String: String]])
            #expect(annotations == ["Which drink?": ["preview": "Earl Grey\nhot", "notes": "extra hot"]])
        }
    }

    @Test func chatAboutThisDeniesTheHookWithTheUsersWords() async throws {
        try await TestDaemon.with { daemon in
            let api = daemon.api()
            let hook = try daemon.fireHook(payload: payload(in: daemon))
            let question = try await pendingQuestion(api)
            try await api.chatAboutQuestion(sessionID: session, requestID: question.requestId, message: "what does it cost?")

            let verdict = try await decision(of: hook)
            #expect(verdict["behavior"] as? String == "deny")
            #expect((verdict["message"] as? String)?.hasSuffix("The user says: what does it cost?") == true)

        }
    }

    @Test func aChatCallThatTheDaemonRefusesIsAnErrorTheCardCanShow() async throws {
        try await TestDaemon.with { daemon in
            let api = daemon.api()
            let hook = try daemon.fireHook(payload: payload(in: daemon))
            let question = try await pendingQuestion(api)
            let empty = try await #require(throws: FardeskAPIError.self) {
                try await api.chatAboutQuestion(sessionID: session, requestID: question.requestId, message: "")
            }
            #expect(empty.code == .invalidRequest)
            try await api.chatAboutQuestion(sessionID: session, requestID: question.requestId, message: nil)
            let again = try await #require(throws: FardeskAPIError.self) {
                try await api.chatAboutQuestion(sessionID: session, requestID: question.requestId, message: nil)
            }
            #expect(again.code == .conflict || again.code == .notFound, "a question that is already closed is refused")
            _ = await hook.result()
        }
    }

    @Test func theChatBodyHasTheFixtureShapes() throws {
        for (name, request) in [("bare", ChatRequest()), ("withMessage", ChatRequest(message: "Before I choose: what does each format cost in size?"))] {
            let sent = try JSONSerialization.jsonObject(with: FardeskJSON.makeEncoder().encode(request)) as? NSDictionary
            let golden = try JSONSerialization.jsonObject(with: Fixtures.data("ChatRequest", name)) as? NSDictionary
            #expect(sent == golden, "\(name)")
        }
    }
}
