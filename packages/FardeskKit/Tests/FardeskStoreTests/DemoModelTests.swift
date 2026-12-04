import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// Demo mode through the real model: every screen's data and every action, on pretend machines, with no network.
@MainActor
struct DemoModelTests {
    private func demoModel() throws -> AppModel {
        AppModel.makeDemo(world: try DemoWorld(replyDelay: .milliseconds(20)))
    }

    private func eventually(_ what: String, _ condition: () -> Bool) async throws {
        let deadline = Date().addingTimeInterval(5)
        while !condition() {
            guard Date() < deadline else { throw DemoTestError.timeout(what) }
            try await Task.sleep(for: .milliseconds(10))
        }
    }

    private func session(_ model: AppModel, endingWith folder: String) throws -> (ref: SessionRef, summary: SessionSummary) {
        for machine in model.state.machines {
            if let found = machine.sessions.first(where: { $0.cwd.hasSuffix(folder) }) {
                return (SessionRef(machineID: machine.id, sessionID: found.id), found)
            }
        }
        throw DemoTestError.timeout("no session \(folder)")
    }

    @Test func startingTheDemoShowsAllMachinesAndSessionsWithoutAnyLogin() async throws {
        let model = try demoModel()
        defer { model.endDemo() }
        await model.start()
        #expect(model.isDemo && model.phase == .ready)
        #expect(model.state.machines.map(\.endpoint.name) == [
            "Build server", "Busy Mini", "Home server", "Laptop", "New Studio", "Old Laptop", "Sleepy iMac", "Studio", "Travel Laptop",
        ], "alphabetical, the list default")
        let online = model.state.machines.filter(\.isOnline).map(\.endpoint.name)
        #expect(online == ["Build server", "Busy Mini", "Laptop", "Studio"], "three online without any network, and the slow one still answers")
        #expect(model.state.machines.map(\.sessions.count).reduce(0, +) == 14)
        #expect(model.machines.endpoints.allSatisfy { $0.url.host()?.hasSuffix(".invalid") == true })
        #expect(Set(model.needsYou.map(\.session.id)).count == 8, "the question, the permission, the plan and the five waits at the computer need the user")
    }

    @Test func everyReasonAMachineIsNotFullyOnlineCanBeBrowsedOnItsOwnPretendMachine() async throws {
        let model = try demoModel()
        defer { model.endDemo() }
        await model.start()
        func kind(_ name: String) throws -> OfflineReason.Kind? {
            let machine = try #require(model.state.machines.first { $0.endpoint.name == name })
            return model.offlineReason(for: machine)?.kind
        }
        #expect(try kind("Studio") == nil)
        #expect(try kind("Busy Mini") == .slow)
        #expect(try kind("Sleepy iMac") == .notOnTailscale)
        #expect(try kind("Travel Laptop") == .notReachable)
        #expect(try kind("Home server") == .daemonNotRunning)
        #expect(try kind("Old Laptop") == .refused)
        #expect(try kind("New Studio") == .notChecked)
        let sleepy = try #require(model.state.machines.first { $0.endpoint.name == "Sleepy iMac" })
        #expect(model.offlineReason(for: sleepy)?.text == "Sleepy iMac is not on Tailscale. It may be asleep or off. On that computer, turn Tailscale on.")
    }

    @Test func everyKindOfWaitingInTheDemoOpensOnACard() async throws {
        let model = try demoModel()
        defer { model.endDemo() }
        await model.start()
        let waiting = model.needsYou
        #expect(Set(waiting.compactMap(\.session.waitingFor)) == [.permission, .question, .terminal], "one session per kind the demo can show")
        var shapes = Set<String>()
        for item in waiting {
            let ref = SessionRef(machineID: item.machineID, sessionID: item.session.id)
            await model.openSession(ref)
            let feed = model.feeds.feed(for: ref)
            let request = feed.pendingRequests + feed.terminalRequests
            let attention = AttentionCard.resolve(session: item.session, feedShowsRequest: !request.isEmpty)
            #expect(request.count + (attention == nil ? 0 : 1) == 1, "\(item.session.title)")
            if let terminal = feed.terminalRequests.first.flatMap(TerminalRequestPresentation.init) {
                shapes.insert(terminal.hasAnswerControl ? "terminal, typable" : "terminal, not typable")
            } else if attention != nil {
                shapes.insert("registry only")
            }
        }
        #expect(shapes == ["terminal, typable", "terminal, not typable", "registry only"])
    }

    @Test func openingASessionShowsItsRowsAndATapOnReplyAnswersInTheFeed() async throws {
        let model = try demoModel()
        defer { model.endDemo() }
        await model.start()
        let (ref, _) = try session(model, endingWith: "invoice-parser")
        await model.openSession(ref)
        let before = model.feeds.feed(for: ref).activities.count
        #expect(before > 3)
        let sent = await model.send("Please add a changelog line", to: ref)
        #expect(sent)
        try await eventually("the pretend reply") { model.feeds.feed(for: ref).activities.count >= before + 2 }
        let last = try #require(model.feeds.feed(for: ref).activities.last)
        guard case .assistant(let reply) = last else { Issue.record("expected the canned reply"); return }
        #expect(reply.text.contains("demo"))
    }

    @Test func approvingAPermissionAndAnsweringAQuestionClearTheNeedsYouListExceptTheWaitsAtTheComputer() async throws {
        let model = try demoModel()
        defer { model.endDemo() }
        await model.start()
        for folder in ["marketing-site", "api-gateway", "recipe-app"] {
            let (ref, _) = try session(model, endingWith: folder)
            await model.openSession(ref)
            let request = try #require(model.feeds.feed(for: ref).pendingRequests.last)
            switch request {
            case .permission(let permission): let done = await model.decide(.allow, requestID: permission.requestId, in: ref); #expect(done)
            case .question(let question): let done = await model.answer(question.options[0], requestID: question.requestId, in: ref); #expect(done)
            default: Issue.record("not a request")
            }
        }
        try await eventually("only the waits at the computer are left") { model.needsYou.count == 5 && model.needsYou.allSatisfy { $0.session.waitingFor == .terminal } }
    }

    /// A started demo and its pretend laptop; the caller ends the demo.
    private func startedLaptop() async throws -> (model: AppModel, laptop: MachineState) {
        let model = try demoModel()
        await model.start()
        guard let laptop = model.state.machines.first(where: { $0.endpoint.name == "Laptop" }) else {
            model.endDemo()
            throw DemoTestError.timeout("no laptop")
        }
        return (model, laptop)
    }

    @Test func aNewSessionStartsOnTheChosenMachine() async throws {
        let (model, laptop) = try await startedLaptop()
        defer { model.endDemo() }
        let before = laptop.sessions.count
        let request = NewSessionRequest(cwd: "/Users/dev/code/marketing-site", prompt: "Add a footer", worktree: false, model: nil)
        let started = await model.newSession(request, on: laptop.id)
        #expect(started != nil)
        try await eventually("the session in the list") { model.state.machines.first { $0.id == laptop.id }?.sessions.count == before + 1 }
    }

    @Test func aNewChatOpensAtOnceIsListedEmptyAndTakesItsFirstMessageInTheComposer() async throws {
        let (model, laptop) = try await startedLaptop()
        defer { model.endDemo() }
        #expect(model.startsEmpty(on: laptop.id))
        let request = NewSessionRequest(cwd: "/Users/dev/code/new-tool", prompt: nil, worktree: false, model: nil)
        let ref = model.createChat(request, on: laptop.id)
        // The chat screen has its chat in the same moment, before the machine answered.
        #expect(model.sessionOrBrowsed(ref)?.title == "new-tool")
        #expect(model.newChats[ref] == .creating)
        #expect(model.newChatHint(ref)?.contains("Write your first message") == true)
        await model.openSession(ref)
        #expect(model.newChats[ref] == .created)
        try await eventually("the new chat in the list") { model.session(ref) != nil }
        #expect(model.feeds.feed(for: ref).activities.isEmpty)
        #expect(model.stepLogs[ref] == nil, "a new chat shows no loading card (\"Loaded 0 rows\")")
        let empty = FeedItems.make(
            FeedInput(version: 0, feed: model.feeds.feed(for: ref), pending: [], delivered: []), style: FeedRowFixtures.style, previous: nil
        ) { _ in [] }
        #expect(model.isEmptyNewChat(ref) && model.isEmptyNewChat(ref, showing: empty), "the feed view asks its render")
        #expect(await model.submit(OutgoingMessage(text: "Add a footer"), to: ref) == .sent)
        try await eventually("the first message and its reply") { model.feeds.feed(for: ref).activities.count >= 2 }
        #expect(!model.isEmptyNewChat(ref))
    }

    @Test func aNewChatThatCannotBeCreatedSaysWhyAboveTheComposerAndItsMessageFails() async throws {
        let model = try demoModel()
        defer { model.endDemo() }
        await model.start()
        let unknown = UUID()
        let ref = model.createChat(NewSessionRequest(cwd: "/x", prompt: nil, worktree: false, model: nil), on: unknown)
        #expect(model.newChats[ref] == .waitingForFirstMessage, "a computer the app does not know has no empty start")
        #expect(await model.submit(OutgoingMessage(text: "hi"), to: ref) == .sent)
        try await eventually("the failed creation") { if case .failed = model.newChats[ref] { true } else { false } }
        #expect(model.newChatFailure(ref)?.actions.first == .tryAgain)
        #expect(model.stepLogs[ref] == nil, "the card says why, not a second line in the feed")
        #expect(model.newChatHint(ref) == nil)
        try await eventually("the message marked failed") { model.outbox.pending(for: ref).first.map { if case .failed = $0.state { true } else { false } } == true }
    }

    @Test func leavingTheDemoDeletesItsScratchFolderAndTheRealModelNeverSawIt() async throws {
        let model = try demoModel()
        await model.start()
        let scratch = try #require(model.demoScratch)
        model.endDemo()
        #expect(!FileManager.default.fileExists(atPath: scratch.path))
        try await StoreSandbox.with { sandbox in
            let real = AppModel(configuration: sandbox.configuration())
            await real.start()
            #expect(!real.isDemo && real.needsOnboarding, "a clean real model is still on the first screen")
        }
    }
}

private enum DemoTestError: Error { case timeout(String) }
