import FardeskFixtures
import FardeskTestDaemon
import FardeskModels
@testable import FardeskStore
import Foundation
import Synchronization
import Testing

/// The real parser, counted by thread and size; off the main thread a test can hold it.
private final class MeasuredParser: Sendable {
    private let state = Mutex((mainBytes: 0, parses: [Int: Int](), held: false))
    private let gate = DispatchSemaphore(value: 0)

    var mainBytes: Int { state.withLock { $0.mainBytes } }

    func parses(of text: String) -> Int { state.withLock { $0.parses[text.utf8.count, default: 0] } }

    func hold() { state.withLock { $0.held = true } }

    func release() {
        state.withLock { $0.held = false }
        gate.signal()
    }

    func parse(_ text: String) -> [ParsedMarkdown] {
        let onMain = Thread.isMainThread
        let wait = state.withLock { state in
            state.parses[text.utf8.count, default: 0] += 1
            if onMain { state.mainBytes += text.utf8.count }
            return state.held && !onMain
        }
        if wait { gate.wait() }
        return ParsedMarkdown.parse(text)
    }
}

/// #453: a cold chat never parses more than the first screen's budget on the main actor.
@MainActor
struct FeedRendererColdTests {
    private static let huge = String(repeating: "A **bold** word with `code`.\n\n", count: 2000)

    private func source(ending answers: [String]) -> RenderSource {
        let source = RenderSource(30)
        source.blocks += answers.enumerated().map { .assistant(id: "tail\($0.offset)", text: $0.element) }
        return source
    }

    private func renderer(_ source: RenderSource, _ parser: MeasuredParser, cache: MarkdownCache = MarkdownCache(limit: 400)) -> FeedRenderer {
        let renderer = FeedRenderer(builder: FeedRowBuilder(cache: cache, parse: parser.parse))
        renderer.start(style: FeedRowFixtures.style) { source.input }
        return renderer
    }

    private func whole(_ renderer: FeedRenderer, version: Int = 1) async throws {
        try await eventually("the whole chat", timeout: .seconds(5), every: .milliseconds(5)) {
            renderer.render?.version == version && renderer.render?.isFirstScreen == false
        }
    }

    @Test func aHugeAnswerIsParsedOffTheMainActorAndShownWhole() async throws {
        let parser = MeasuredParser()
        let renderer = renderer(source(ending: [Self.huge]), parser)
        #expect(parser.mainBytes == 0, "\(parser.mainBytes) bytes were parsed on the main actor")
        try await whole(renderer)
        #expect(renderer.render?.blockCount == 31 && renderer.render?.lastBlock?.id == "tail0")
        #expect(parser.parses(of: Self.huge) == 1 && parser.mainBytes == 0)
    }

    @Test func severalAnswersOverTheBudgetTogetherStayWithinItOnTheMainActor() async throws {
        let parser = MeasuredParser()
        let answers = (0..<4).map { String(repeating: "word ", count: 340 + $0) }
        let renderer = renderer(source(ending: answers), parser)
        #expect(parser.mainBytes <= FeedItems.firstScreenCharacters, "\(parser.mainBytes) bytes were parsed on the main actor")
        #expect(renderer.render?.isFirstScreen == true && renderer.render?.lastBlock?.id == "tail3", "the newest rows are there at once")
        try await whole(renderer)
        #expect(renderer.render?.blockCount == 34)
    }

    @Test func aRowThatArrivesWhileTheHugeAnswerIsParsedIsShownAfterIt() async throws {
        let parser = MeasuredParser()
        parser.hold()
        defer { parser.release() }
        let source = source(ending: [Self.huge])
        let renderer = renderer(source, parser)
        source.addStep()
        try? await Task.sleep(for: .milliseconds(60))
        #expect(renderer.render == nil && parser.mainBytes == 0, "nothing is parsed or shown while the answer is built")
        parser.release()
        try await whole(renderer, version: 2)
        #expect(renderer.render?.blockIDs.suffix(2) == ["tail0", "step31"])
        #expect(parser.parses(of: Self.huge) == 1)
    }

    @Test func aHugeAnswerTheCacheHoldsShowsAtOnce() {
        let cache = MarkdownCache(limit: 400)
        _ = cache.parsed(Self.huge)
        let renderer = renderer(source(ending: [Self.huge]), MeasuredParser(), cache: cache)
        #expect(renderer.render?.lastBlock?.id == "tail0")
    }

    /// The numbers of the ticket: how long `start` keeps the main actor, cold, short and oversized.
    @Test func timeOfTheFirstFrameIsPrinted() {
        for (name, tail) in [("short", "Done **now**."), ("oversized", Self.huge)] {
            let times = (0..<10).map { _ in
                let source = source(ending: [tail])
                let began = ContinuousClock.now
                _ = renderer(source, MeasuredParser())
                return began.duration(to: .now)
            }.sorted()
            print("SPEED cold start, \(name) chat, 10 samples: median \(times[5]), worst \(times[9])")
        }
    }
}
