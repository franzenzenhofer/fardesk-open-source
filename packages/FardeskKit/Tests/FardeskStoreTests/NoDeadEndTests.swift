import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// STATES.md: no chat sits stuck. Every card a session can open on has an answer control or "Fix it", and a working
/// session that does not move says so.
struct NoDeadEndTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private let stalledAt = "2027-01-15T07:50:00.000Z"
    private let noLabel: [String: any Sendable] = ["label": ["name": NSNull(), "color": NSNull(), "pinned": false] as [String: any Sendable]]

    private func activity(_ json: String) throws -> Activity {
        try FardeskJSON.makeDecoder().decode(Activity.self, from: Data(json.utf8))
    }

    // MARK: Every attention card has a way out

    @Test func everyAttentionCardOffersAnAnswerControlOrFixIt() throws {
        let reasons: [any Sendable] = ["permission", "question", "dialog", "terminal", "unknown", NSNull()]
        var cards: [AttentionCard] = []
        var sessions: [SessionSummary] = []
        for reason in reasons {
            let session = try Fixtures.session("waitingPermission", overriding: ["waitingFor": reason])
            sessions.append(session)
            cards.append(try #require(AttentionCard.resolve(session: session, feedShowsRequest: false)))
        }
        let stalled = try Fixtures.session("working", overriding: ["stalledSince": stalledAt])
        sessions.append(stalled)
        cards.append(try #require(AttentionCard.resolve(session: stalled, feedShowsRequest: false, now: now)))
        for (card, session) in zip(cards, sessions) { #expect(card.isActionable(for: session), "\(card)") }
        #expect(cards.contains { if case .loadingRequest = $0 { true } else { false } })
        #expect(cards.contains { if case .atComputer = $0 { true } else { false } })
        #expect(cards.contains { if case .stalled = $0 { true } else { false } })
    }

    @Test func aDialogOfAnUnknownKindOffersFixItButAKnownOneAnswers() throws {
        let unknown = try activity(#"{"kind":"dialog","id":"d1","ts":"2027-01-15T08:00:00.000Z","requestId":"r1","dialogKind":"new_kind","choices":["dismiss"],"payload":{}}"#)
        let known = try activity(#"{"kind":"dialog","id":"d2","ts":"2027-01-15T08:00:00.000Z","requestId":"r2","dialogKind":"cold_resume_quota","choices":["resume"],"payload":{}}"#)
        guard case .dialog(let unknownDialog) = unknown, case .dialog(let knownDialog) = known else { Issue.record("not dialogs"); return }
        let unknownCard = DialogPresentation(unknownDialog, now: now)
        #expect(!unknownCard.hasAnswerControl && unknownCard.offersFixIt)
        let knownCard = DialogPresentation(knownDialog, now: now)
        #expect(knownCard.hasAnswerControl && !knownCard.offersFixIt)
    }

    @Test func aHandedOffRequestThatCannotBeTypedOffersFixIt() throws {
        func presentation(_ typable: String) throws -> TerminalRequestPresentation {
            let json = #"{"kind":"question","id":"q","ts":"2027-01-15T08:00:00.000Z","requestId":"q1","text":"Tea?","options":["Tea","Coffee"],"state":"terminal"\#(typable)}"#
            return try #require(TerminalRequestPresentation(try activity(json)))
        }
        let typable = try presentation(",\"typable\":true")
        let stuck = try Fixtures.session("waitingPermission", overriding: ["replyMode": "composer"])
        #expect(typable.hasAnswerControl && !typable.offersFixIt(for: stuck), "a typable hand-off answers itself")
        let notTypable = try presentation("")
        #expect(!notTypable.hasAnswerControl && notTypable.offersFixIt(for: stuck))
    }

    /// #204: Fix it alone is no answer to a plan or a permission at the computer. Every such card offers the answer, Take
    /// over, or says why neither is possible (then Fix it is the last resort beside that reason).
    @Test func aPlanOrPermissionAtTheComputerIsNeverFixItAlone() throws {
        let plan = ##""tool":"ExitPlanMode","title":"Ready to code?","summary":"Brew tea","plan":"# Brew tea","planChoices":["approve_auto","approve_manual","revise"]"##
        let bash = #""tool":"Bash","title":"Allow command?","summary":"npm test""#
        for (tool, isPlan) in [(plan, true), (bash, false)] {
            for typable in ["", #","typable":false"#, #","typable":true"#] {
                let json = #"{"kind":"permission","id":"p","ts":"2027-01-15T08:00:00.000Z","requestId":"p1",\#(tool),"cwd":"/x","destructive":false,"state":"terminal"\#(typable)}"#
                let shown = try #require(TerminalRequestPresentation(try activity(json)))
                for replyMode in ["composer", "takeover"] {
                    let session = try Fixtures.session("waitingPermission", overriding: ["waitingFor": "terminal", "replyMode": replyMode])
                    let fixItAlone = !shown.hasAnswerControl && !shown.offersTakeover(for: session) && shown.whyNotFromHere(for: session) == nil
                    #expect(!fixItAlone && shown.isActionable(for: session), "plan \(isPlan) \(typable) \(replyMode)")
                    if typable.contains("true") { #expect(shown.hasAnswerControl, "plan \(isPlan): a typable request answers itself") }
                }
            }
        }
    }

    @Test func aWaitAtTheComputerWithoutARequestSaysWhyWhenItCannotBeTakenOver() throws {
        let composer = try Fixtures.session("waitingPermission", overriding: ["waitingFor": "terminal", "replyMode": "composer"])
        let card = try #require(AttentionCard.resolve(session: composer, feedShowsRequest: false))
        #expect(card.whyNotFromHere(for: composer) == CardWords.atComputerWhy)
        #expect(card.offersFixIt(for: composer) && card.isActionable(for: composer))
        let takeable = try Fixtures.session("waitingPermission", overriding: ["waitingFor": "terminal", "replyMode": "takeover"])
        let takeover = try #require(AttentionCard.resolve(session: takeable, feedShowsRequest: false))
        #expect(takeover.whyNotFromHere(for: takeable) == nil && takeover.isActionable(for: takeable))
    }

    // MARK: A new chat (#217, #224)

    @Test func closeAloneIsADeadEnd() {
        #expect(NewChatFailure.isDeadEnd([.close]))
        #expect(NewChatFailure.isDeadEnd([]))
        #expect(!NewChatFailure.isDeadEnd([.tryAgain, .close]))
    }

    @Test func aFailedStartOffersTryAgainChangeSomethingAnotherAgentAndCloseLast() {
        let agents = NewChatAgentChoice(agents: [
            AgentInfo(id: "claude", displayName: "Claude", capabilities: ["start"]),
            AgentInfo(id: "pi", displayName: "Pi", capabilities: ["start"]),
        ])
        let pi = NewChatFailure(reason: "Pi ended while starting (exit code 3)", machine: "Studio", failedAgent: "pi", agents: agents)
        #expect(pi.headline == "Pi could not start on Studio.")
        #expect(pi.actions == [.tryAgain, .changeSomething, .startWith(agentID: "claude", name: "Claude"), .close])
        #expect(!NewChatFailure.isDeadEnd(pi.actions))
        let alone = NewChatFailure(reason: "offline", machine: "Laptop", failedAgent: nil, agents: .unasked)
        #expect(alone.headline == "The chat could not start on Laptop.")
        #expect(alone.actions == [.tryAgain, .changeSomething, .close], "no other agent, still a way on")
        #expect(Set(pi.actions.map(\.identifier)).count == pi.actions.count)
        #expect(pi.actions.map(\.title) == ["Try again", "Change something", "Start with Claude", "Close"])
    }

    @Test func aChatThatIsNotThereWaitsThenSaysWhyWithTryAgain() {
        #expect(ChatMissing.phase(waited: 1, machineName: "Studio", online: true) == .waiting("Opening the chat on Studio..."))
        #expect(ChatMissing.phase(waited: ChatMissing.wait, machineName: "Studio", online: true) == .missing("Studio does not list this chat."))
        guard case .missing(let offline) = ChatMissing.phase(waited: 60, machineName: "Studio", online: false) else {
            Issue.record("an offline computer is said")
            return
        }
        #expect(offline.hasPrefix("Studio is offline"))
        guard case .missing = ChatMissing.phase(waited: 0, machineName: nil, online: false) else {
            Issue.record("a computer that is gone is said at once")
            return
        }
        #expect(!NewChatFailure.isDeadEnd(ChatMissing.actions))
    }

    // MARK: Every failure of a computer (round 15 row 3.4, #218)

    /// The app's sources, read by the checks below.
    private static let appSources: URL = {
        var root = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { root.deleteLastPathComponent() }
        return root.appendingPathComponent("apps/Fardesk/Sources")
    }()

    private static let storeSources: URL = {
        var root = URL(fileURLWithPath: #filePath)
        for _ in 0..<3 { root.deleteLastPathComponent() }
        return root.appendingPathComponent("Sources/FardeskStore")
    }()

    private static func swiftFiles(in folder: URL) throws -> [(name: String, text: String)] {
        let files = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: nil)?.compactMap { $0 as? URL } ?? []
        return try files.filter { $0.pathExtension == "swift" }.map { url in
            (String(url.path.dropFirst(folder.path.count + 1)), try String(contentsOf: url, encoding: .utf8))
        }
    }

    @Test func everyFailureSurfaceOffersTryAgainOrReportNeverCloseAlone() {
        let machine = UUID()
        for surface in FailureSurface.allCases {
            for record in [nil, "f-0b7d2e94c1a85f36"] {
                let failure = FailureContext(
                    failureId: record, machineID: machine, machineName: "Studio", action: "start the chat", reason: "x", surface: surface, chatID: nil)
                for state in [nil, FailureReportState.sending, .reported(nil), .kept] {
                    let ways = FailureWays.ways(for: failure, report: state)
                    #expect(!FailureWays.isDeadEnd(ways), "\(surface) \(record ?? "without a record") \(String(describing: state))")
                    #expect(ways.first == .tryAgain, "\(surface): Try again comes first, also from an older daemon")
                    #expect(ways.contains { $0.isReport } == (record != nil), "\(surface): Report exactly when the computer recorded it")
                }
            }
        }
        #expect(FailureWays.isDeadEnd([]))
    }

    @Test func everyFailureSurfaceDrawsItsControlsFromFailureWays() throws {
        // A card hands its failure to the one card frame (`report:`), whose button stack draws FailureWaysView above Close.
        let frame = try String(contentsOf: Self.appSources.appendingPathComponent("CardFrame.swift"), encoding: .utf8)
        #expect(frame.contains("FailureWaysView(failure: report"))
        for surface in FailureSurface.allCases {
            let source = try String(contentsOf: Self.appSources.appendingPathComponent(surface.viewFile), encoding: .utf8)
            let handsItToTheFrame = source.contains("CardFrame(") && source.contains("report: failure.context")
            #expect(source.contains("FailureWaysView(") || source.contains("failureWays(for:") || handsItToTheFrame, "\(surface.viewFile) must draw \(surface) from FailureWays")
            if let own = surface.ownTryAgain { #expect(source.contains(own), "\(surface.viewFile): its own Try again \(own)") }
        }
        let control = try String(contentsOf: Self.appSources.appendingPathComponent("FailureWaysView.swift"), encoding: .utf8)
        #expect(control.contains("model.failureWays(for:") && control.contains("model.act("))
    }

    /// A NEW view that shows a failure cannot slip past: every app source that reads a failure the model holds (the alert,
    /// a notice, a step log, a message's failure, a new chat's failure) or raises an alert is a listed surface, or is
    /// listed here with why it draws none itself.
    @Test func noOtherAppViewShowsAFailure() throws {
        let passesItOn: [String: String] = [
            "SessionView.swift": "hands a new chat's failure to NewChatFailureCard and its step log to StepLogView",
            "SessionListView.swift": "places the list's NoticeRow",
            "CoordinatorView.swift": "places StepLogView and NoticeRow",
            "SessionFeedOverlays.swift": "places StepLogView",
            "FeedView.swift": "tells the feed whether a step log shows (FeedStepLog draws it with StepLogView)",
            "DeliveryMarkView.swift": "colours the footer of the message surface (PendingMessageRow)",
            "MessageDetailsSheet.swift": "the Info screen of a message; the message itself carries Try again and Report",
            "AppLock/AppLockSettingsView.swift": "an alert about this device's lock, not a computer's failure",
            "FailureWaysView.swift": "the control itself",
            "OpenedPairingLink.swift": "an alert with the pairing text of a link opened from outside; no computer failed",
        ]
        let reads = ["lastError", "notices[", "stepLogs[", "log.steps", "isFailed", "isFailure", "canRetry", "newChatFailure(", ".alert("]
        let surfaces = Set(FailureSurface.allCases.map(\.viewFile))
        var unlisted: [String] = []
        for file in try Self.swiftFiles(in: Self.appSources) where !surfaces.contains(file.name) && passesItOn[file.name] == nil {
            let hits = reads.filter { file.text.contains($0) }
            if !hits.isEmpty { unlisted.append("\(file.name): \(hits.joined(separator: ", "))") }
        }
        #expect(unlisted.isEmpty, "a view shows a failure that is not a FailureSurface: \(unlisted)")
        for name in passesItOn.keys { #expect(FileManager.default.fileExists(atPath: Self.appSources.appendingPathComponent(name).path), "\(name) is gone") }
    }

    /// The store side: every failed step and every failed notice of a call to a computer carries its context (its Try
    /// again), and the alert of a computer's failure gets one.
    @Test func everyFailureTheStoreShowsCarriesItsTryAgain() throws {
        var missing: [String] = []
        for file in try Self.swiftFiles(in: Self.storeSources) {
            for line in file.text.components(separatedBy: "\n") {
                let code = line.trimmingCharacters(in: .whitespaces)
                guard !code.hasPrefix("///"), !code.hasPrefix("//"), !code.contains("func ") else { continue }
                // `raise(message` in handleFailure: the alert of a computer's failure (the other alerts are about this device).
                let carrier = code.contains("failStep(") || code.contains("showNotice(.failed(") || (file.name == "AppModel.swift" && code.contains("raise(message"))
                if carrier, !code.contains("failure:") { missing.append("\(file.name): \(code)") }
            }
        }
        #expect(missing.isEmpty, "\(missing)")
    }

    @MainActor
    private func demo(_ trouble: DemoTrouble = DemoTrouble()) async throws -> (AppModel, SessionRef) {
        let model = AppModel.makeDemo(world: try DemoWorld(replyDelay: .milliseconds(20), trouble: trouble))
        await model.start()
        model.demoActionsAllowed = true
        let idle: (SessionSummary) -> Bool = { $0.status == .idle && $0.can(.message) }
        let machine = try #require(model.state.machines.first { $0.sessions.contains(where: idle) })
        let session = try #require(machine.sessions.first(where: idle))
        return (model, SessionRef(machineID: machine.id, sessionID: session.id))
    }

    @MainActor
    private func waitFor(_ condition: () -> Bool) async throws {
        let deadline = Date().addingTimeInterval(10)
        while !condition(), Date() < deadline { try await Task.sleep(for: .milliseconds(10)) }
    }

    @MainActor
    @Test func theAlertOfAComputerOffersTryAgainAndSaysASecondFailureAgain() async throws {
        let (model, ref) = try await demo()
        defer { model.endDemo() }
        // The demo's Coordinator refuses (501), as a computer with the Coordinator off does.
        #expect(await model.askCoordinator("What needs me?", on: ref.machineID) == nil)
        let failure = try #require(model.lastErrorFailure)
        #expect(failure.surface == .alert && failure.failureId == nil && model.failureWays(for: failure) == [.tryAgain])
        model.tryAgain(failure)
        #expect(model.lastError == nil)
        try await waitFor { model.lastError != nil }
        #expect(model.lastErrorFailure?.action == "ask the coordinator", "Try again asked again and its failure is said again")
    }

    @MainActor
    @Test func aFailedNoticeOfAComputerOffersTryAgain() async throws {
        let (model, ref) = try await demo()
        defer { model.endDemo() }
        #expect(await !model.setImage(Data([0xFF, 0xD8, 0xFF]), mediaType: "image/jpeg", for: ref))
        let failure = try #require(model.notices[.session(ref)]?.failure)
        #expect(failure.surface == .notice && failure.chat == ref && model.failureWays(for: failure) == [.tryAgain])
    }

    @MainActor
    @Test func aFailedStepOfAComputerOffersTryAgainWhichTakesItsPlace() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, endpoints) = try await sandbox.startedModelWithDeadMachines(["Box"])
            let ref = SessionRef(machineID: endpoints[0].id, sessionID: "0b5c1a2e-0000-4000-8000-000000000000")
            #expect(await model.resume(ref) == nil)
            let step = try #require(model.stepLogs[ref]?.steps.last)
            let failure = try #require(step.failure)
            #expect(failure.surface == .step && failure.action == "resume the chat" && model.failureWays(for: failure) == [.tryAgain])
            model.tryAgain(failure)
            #expect(model.stepLogs[ref]?.steps.contains { $0.id == step.id } != true, "the failed step makes room for the new attempt")
            try await waitFor { model.stepLogs[ref]?.steps.contains { $0.failure != nil } == true }
            #expect(model.stepLogs[ref]?.steps.count == 1)
            model.stop()
        }
    }

    @MainActor
    @Test func aMessageNotSentByAComputerCarriesItsFailure() async throws {
        var trouble = DemoTrouble()
        trouble.refuseFirstSend = true
        let (model, ref) = try await demo(trouble)
        defer { model.endDemo() }
        _ = await model.submit(OutgoingMessage(text: "hello"), to: ref)
        try await waitFor { model.outbox.pending(for: ref).first?.failure != nil }
        let message = try #require(model.outbox.pending(for: ref).first)
        let failure = try #require(message.failure)
        #expect(message.canRetry && failure.surface == .message && failure.action == "send the message")
        #expect(model.failureWays(for: failure) == [.tryAgain], "the demo's refusal names no record")
        model.retry(message.id)
        #expect(model.outbox.message(message.id)?.failure == nil, "sending again drops the failure")
    }

    // MARK: Stalled sessions

    @Test func stalledSinceDecodesPresentNullAndAbsent() throws {
        let present = try Fixtures.session("working", overriding: ["stalledSince": stalledAt])
        #expect(present.stalledSince != nil)
        let null = try Fixtures.session("working", overriding: ["stalledSince": NSNull()])
        #expect(null.stalledSince == nil)
        let absent = try Fixtures.session("working")
        #expect(absent.stalledSince == nil)
    }

    @Test func aStalledWorkingRowSaysNoProgressAndWearsTheNeedsYouBadge() throws {
        let session = try Fixtures.session("working", overriding: noLabel.merging(["stalledSince": stalledAt, "summary": "Fixing the tasks file"]) { $1 })
        let row = SessionRowModel(session: session, now: now)
        #expect(row.preview == "No progress for 10 min · Fixing the tasks file")
        #expect(row.badge == .needsYou)
        let normal = SessionRowModel(session: try Fixtures.session("working"), now: now)
        #expect(normal.badge == .working && normal.preview.hasPrefix("Working"))
    }

    @Test func theStallIsAtLeastOneMinuteAndOnlyForWorkingSessions() throws {
        let fresh = try Fixtures.session("working", overriding: ["stalledSince": "2027-01-15T07:59:59.000Z"])
        #expect(AttentionCard.resolve(session: fresh, feedShowsRequest: false, now: now) == .stalled(minutes: 1))
        let ended = try Fixtures.session("endedTakeover", overriding: ["stalledSince": stalledAt])
        #expect(AttentionCard.resolve(session: ended, feedShowsRequest: false, now: now) == nil)
        #expect(SessionRowModel(session: ended, now: now).badge == .stopped)
        let stalled = CardFace.attention(.stalled(minutes: 7), session: fresh)
        #expect(stalled.notes == ["No progress for 7 min. Tap Fix it to have a new Claude check."])
    }
}
