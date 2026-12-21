import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// Claude Code's own dialogs (feature `claude-dialogs`): decoding, wording and the answer route. The app decides nothing.
@MainActor
struct DialogTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func dialog(kind: String = "cold_resume_quota", choices: [String], payload: String, extra: String = "") throws -> DialogActivity {
        let json = #"""
        {"kind":"dialog","id":"d1","ts":"2027-01-15T08:00:00.000Z","requestId":"r1","dialogKind":"\#(kind)",
         "choices":[\#(choices.map { "\"\($0)\"" }.joined(separator: ","))],"payload":\#(payload)\#(extra)}
        """#
        let activity = try FardeskJSON.makeDecoder().decode(Activity.self, from: Data(json.utf8))
        guard case .dialog(let found) = activity else { throw DialogTestError.notADialog }
        return found
    }

    private enum DialogTestError: Error { case notADialog }

    private var coldPayload: String {
        let since = Int((now.timeIntervalSince1970 - 3 * 3_600) * 1_000)
        return #"{"inactiveSince":\#(since),"contextTokens":426000,"percentOfFiveHourLimit":12.4,"trigger":"send","focusedAction":"resume","offersLookUp":true,"offersSummary":true}"#
    }

    @Test func aDialogDecodesWithUnknownFieldsAndUnknownPayloadShapes() throws {
        let known = try dialog(choices: ["resume", "dismiss"], payload: coldPayload, extra: #","somethingNew":{"a":[1,2,null]}"#)
        #expect(known.requestId == "r1" && known.choices == ["resume", "dismiss"] && known.isPending)
        #expect(known.payload["contextTokens"]?.number == 426_000)
        let odd = try dialog(kind: "future_kind", choices: ["dismiss"], payload: #"[1,"two",{"three":3}]"#)
        #expect(odd.payload.isEmpty, "a payload that is no object never fails the list")
        let nested = try dialog(kind: "future_kind", choices: [], payload: #"{"deep":{"list":[true,null,1.5,"x"]}}"#)
        #expect(nested.payload["deep"] != nil && nested.choices.isEmpty)
    }

    @Test func anOpenDialogIsAPendingRequestAndAnAnsweredOneIsNot() throws {
        let open = try dialog(choices: ["resume"], payload: coldPayload)
        #expect(Activity.dialog(open).isPendingRequest)
        let closed = try dialog(choices: ["resume"], payload: coldPayload, extra: #","state":"answered""#)
        #expect(!Activity.dialog(closed).isPendingRequest)
        #expect(FeedBlock.group([.dialog(closed)]).first == .note(id: "d1", symbolName: FardeskSymbol.question, text: "Resume this conversation? (answered)"))
    }

    @Test func theColdResumeDialogSpeaksInClaudeCodesWords() throws {
        let all = ["resume", "new_conversation", "compact", "dismiss"]
        let shown = DialogPresentation(try dialog(choices: all, payload: coldPayload), now: now)
        #expect(shown.title == "Resume this conversation?")
        #expect(shown.text == "This chat was idle for 3 h and holds 426k tokens. Resuming uses about 12% of your 5-hour usage limit.")
        #expect(shown.buttons.map(\.title) == ["Resume", "Start a new conversation", "Resume from summary", "Not now"])
        #expect(shown.buttons.map(\.answer) == all)
        #expect(shown.buttons.filter(\.isFocused).map(\.answer) == ["resume"])
    }

    @Test func theDaemonsOwnColdQuestionSaysThatAMessageWaitsAndWhatFailed() throws {
        let since = Int((now.timeIntervalSince1970 - 3 * 3_600) * 1_000)
        let choices = ["resume", "new_conversation", "compact", "discard"]
        let asked = DialogPresentation(try dialog(choices: choices, payload: #"{"inactiveSince":\#(since),"contextTokens":150000,"askedBy":"fardesk"}"#), now: now)
        #expect(asked.text == "This chat was idle for 3 h and holds 150k tokens. Your message waits until you choose.")
        #expect(asked.buttons.map(\.title) == ["Resume", "Start a new conversation", "Resume from summary", "Don't send"])
        #expect(asked.buttons.filter(\.isFocused).isEmpty)
        let problem = "The summary (/compact) did not work: timeout. Your message still waits: choose again."
        let again = DialogPresentation(try dialog(choices: choices, payload: #"{"inactiveSince":\#(since),"contextTokens":150000,"askedBy":"fardesk","problem":"\#(problem)"}"#), now: now)
        #expect(again.text == "This chat was idle for 3 h and holds 150k tokens. \(problem)")
    }

    /// L-6: the card shows the words of every message the question still holds, so the owner sees what an answer sends.
    /// What was dropped or sent already is not listed; a daemon before the field sends no words and the card shows none.
    @Test func theColdQuestionShowsTheWordsOfTheMessagesItHolds() throws {
        let messages = #","messages":[{"clientMessageId":"c1","state":"held","text":"Run the tests"},{"clientMessageId":"c2","state":"not_sent","reason":"Not sent.","text":"dropped words"},{"clientMessageId":"c3","state":"held","text":"  "},{"clientMessageId":"c4","state":"held","text":"And push","future":1}]"#
        let shown = DialogPresentation(try dialog(choices: ["resume", "discard"], payload: #"{"askedBy":"fardesk"}"#, extra: messages), now: now)
        #expect(shown.heldTexts == ["Run the tests", "And push"])
        let older = DialogPresentation(try dialog(choices: ["resume"], payload: "{}", extra: #","messages":[{"clientMessageId":"c1","state":"held"}]"#), now: now)
        #expect(older.heldTexts.isEmpty)
    }

    /// #531: every held message is readable whole before the owner answers. The card folds it only where the preview
    /// pattern folds, and that fold can be opened, so the last instruction is never lost.
    @Test func everyHeldMessageCanBeReadWholeBeforeAnswering() throws {
        let last = "Finally, push the branch."
        let long = (1...20).map { "step \($0)" }.joined(separator: "\n") + "\n" + last
        let short = "Run the tests"
        let messages = #","messages":[{"clientMessageId":"c1","state":"held","text":"\#(short)"},{"clientMessageId":"c2","state":"held","text":"\#(long.replacingOccurrences(of: "\n", with: "\\n"))"}]"#
        let shown = DialogPresentation(try dialog(choices: ["resume", "discard"], payload: #"{"askedBy":"fardesk"}"#, extra: messages), now: now)
        #expect(shown.heldPreviews.map(\.text) == [short, long], "in the order the daemon sent them")
        #expect(!shown.heldPreviews[0].isCollapsible)
        let big = shown.heldPreviews[1]
        #expect(big.isCollapsible && big.needsScrolling)
        #expect(big.shown(.full).hasSuffix(last), "the last instruction stays in the readable text")
        #expect(!big.shown(.collapsed).hasSuffix(last), "and the fold can be opened to it")
        #expect(big.hiddenLineCount(.collapsed) == big.lines.count - QuestionDetails.Preview.collapsedLineCount)
    }

    @Test func sizesAndDurationsUseTheShortLabels() {
        #expect([950, 426_000, 1_200_000].map(UsageLabels.tokens) == ["950", "426k", "1.2M"])
        let labels = [60, 3 * 3_600, 2 * 86_400].map { UsageLabels.idle(since: now.addingTimeInterval(-Double($0)), now: now) }
        #expect(labels == ["1 min", "3 h", "2 d"])
    }

    @Test func aDialogKindThisVersionDoesNotKnowOffersOnlyNotNow() throws {
        let shown = DialogPresentation(try dialog(kind: "future_kind", choices: ["yes", "dismiss"], payload: "{}"), now: now)
        #expect(shown.text == "Claude Code asks something this app cannot show. Tap Fix it, or update the app.")
        #expect(shown.buttons.map(\.title) == ["Not now"] && shown.buttons.map(\.answer) == ["dismiss"])
        let stuck = DialogPresentation(try dialog(kind: "future_kind", choices: ["yes"], payload: "{}"), now: now)
        #expect(stuck.buttons.isEmpty)
    }

    @Test func aWaitingSessionForADialogNeedsYouAndLoadsTheCard() throws {
        let session = try Fixtures.session("working", overriding: ["status": "waiting", "waitingFor": "dialog"])
        #expect(session.waitingFor == .dialog && session.waitingFor?.phoneCanAnswer == true)
        #expect(AttentionCard.resolve(session: session, feedShowsRequest: false) == .loadingRequest("Loading what Claude Code asks..."))
        #expect(AttentionCard.resolve(session: session, feedShowsRequest: true) == nil)
        #expect(SessionPresentation(session: session, now: now).statusLabel == "Needs your answer")
    }

    nonisolated static let accepted = LocalHTTPResponse(body: Data(#"{"ok":true}"#.utf8))

    func withModel(
        answering answer: @escaping @Sendable (LocalHTTPRequest) -> LocalHTTPResponse = { _ in DialogTests.accepted },
        _ body: (AppModel, LocalHTTPServer, SessionRef) async throws -> Void
    ) async throws {
        let server = try LocalHTTPServer(handler: answer)
        try await server.start()
        defer { server.stop() }
        // The sandbox scope empties the Keychain service afterwards: the token below is a real Keychain item.
        try await StoreSandbox.with { sandbox in
            let endpoint = MachineEndpoint(name: "Box", url: try #require(URL(string: "http://127.0.0.1:\(server.port)")))
            var list = MachineList()
            list.add(endpoint)
            try sandbox.keychainTokens.save("t0k", endpoint.id)
            try sandbox.machinesFile.save(list)
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            model.stop()
            try await body(model, server, SessionRef(machineID: endpoint.id, sessionID: "s1"))
        }
    }

    @Test func theModelSendsTheChosenAnswerToTheDialogRoute() async throws {
        try await withModel { model, server, ref in
            #expect(await model.answerDialog(ref, requestID: "r1", answer: "new_conversation"))
            let sent = try #require(server.requests.first { $0.path.contains("/dialog/") }, "the answer went to the dialog route")
            #expect(sent.method == "POST" && sent.path == "/v1/sessions/s1/dialog/r1")
            #expect(String(decoding: sent.body, as: UTF8.self) == #"{"answer":"new_conversation"}"#)
        }
    }

    @Test func sendingToALongIdleSessionHoldsNothingBack() async throws {
        try await withModel { model, server, ref in
            #expect(await model.submit(OutgoingMessage(text: "go on"), to: ref) == .sent)
            let arrived = try await waitUntil { server.requests.contains { $0.path == "/v1/sessions/s1/message" } }
            #expect(arrived, "the message went to the machine at once")
        }
    }
}
