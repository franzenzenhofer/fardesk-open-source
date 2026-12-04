import FardeskModels
import FardeskSearch
import FardeskStore
import Foundation
import Testing

/// A pretend computer for the finder: the folders it has, the questions it was asked, one question it holds until it is
/// cancelled, and the timer of the schedule, which fires only when the test says so.
private actor Computer {
    let tree: [String]
    var asked: [String] = []
    var dropped: [String] = []
    var silent = false
    var held: String?
    private var timer: CheckedContinuation<Void, Never>?
    private(set) var delays: [TimeInterval] = []

    init(_ tree: [String]) { self.tree = tree }

    func answer(_ query: String) async -> FolderSearch? {
        asked.append(query)
        if query == held {
            guard (try? await Task.sleep(for: .seconds(60))) != nil else {
                dropped.append(query)
                return nil
            }
        }
        guard !silent else { return nil }
        let parent = query.hasSuffix("/") ? String(query.dropLast()) : (query as NSString).deletingLastPathComponent
        let start = query.hasSuffix("/") ? "" : (query as NSString).lastPathComponent
        let inside = tree.filter { ($0 as NSString).deletingLastPathComponent == parent && ($0 as NSString).lastPathComponent.hasPrefix(start) }
        let named = tree.filter { ($0 as NSString).lastPathComponent.contains(query) }
        return FolderSearch(folders: (query.hasPrefix("/") ? inside : named).map { FolderSearch.Folder(path: $0, recent: false) })
    }

    func wait(_ seconds: TimeInterval) async {
        delays.append(seconds)
        await withCheckedContinuation { timer = $0 }
    }

    func fireTimer() -> Bool {
        guard let timer else { return false }
        timer.resume()
        self.timer = nil
        return true
    }

    func set(silent: Bool) { self.silent = silent }
    func hold(_ query: String) { held = query }
}

@MainActor
@Suite("Find a folder: one computer, the timing rule of the search, a walk down by taps")
struct FolderFinderTests {
    private static let tree = ["/srv", "/srv/app", "/srv/app/web", "/srv/apple", "/srv/data", "/srv/empty"]

    /// A finder that lists the folders under /srv, with the row of "app".
    private func listedUnderSrv() async throws -> (Computer, FolderFinder, FolderRow) {
        let computer = Computer(Self.tree)
        let finder = finder(computer)
        finder.type("/srv/")
        await finder.settle()
        let app = try #require(finder.list(start: [], machine: "Studio").groups.first?.rows.first { $0.name == "app" })
        return (computer, finder, app)
    }

    private func finder(_ computer: Computer) -> FolderFinder {
        FolderFinder(search: { query, _ in await computer.answer(query) }, sleep: { await computer.wait($0) })
    }

    private func fire(_ computer: Computer) async {
        while await !computer.fireTimer() { await Task.yield() }
    }

    @Test("The first text is asked at once, later keys wait for the one 0.1 s timer and ask the newest text once")
    func timing() async {
        let computer = Computer(Self.tree)
        let finder = finder(computer)
        finder.type("a")
        await finder.settle()
        #expect(finder.answer?.text == "a")
        finder.type("ap")
        finder.type("app")
        #expect(finder.list(start: [], machine: "Studio").status == .searching)
        #expect(finder.list(start: [], machine: "Studio").groups.first?.rows.isEmpty == false, "the last list stays")
        await fire(computer)
        await finder.settle()
        #expect(await computer.asked == ["a", "app"])
        let delays = await computer.delays
        #expect(delays.count == 1 && abs((delays.first ?? 0) - SearchSchedule.coalescing) < 0.001, "one timer of 0.1 s")
        #expect(finder.list(start: [], machine: "Studio").status == .found)
    }

    @Test("A newer text cancels the question still running")
    func cancel() async {
        let computer = Computer(Self.tree)
        await computer.hold("slow")
        let finder = finder(computer)
        finder.type("slow")
        while await computer.asked.isEmpty { await Task.yield() }
        finder.type("data")
        await finder.settle()
        #expect(finder.answer?.text == "data", "nothing was shown yet, so the newer text is asked at once")
        while await computer.dropped.isEmpty { await Task.yield() }
        #expect(await computer.dropped == ["slow"])
    }

    @Test("A tap walks down: its path goes into the field, its folders are listed, and Use picks it")
    func walkDown() async throws {
        let (computer, finder, app) = try await listedUnderSrv()
        finder.walkDown(into: app)
        #expect(finder.text == "/srv/app/")
        await fire(computer)
        await finder.settle()
        let inside = finder.list(start: [], machine: "Studio")
        #expect(inside.groups.first?.rows.map(\.path) == ["/srv/app/web"])
        #expect(inside.pick?.path == "/srv/app")
    }

    @Test("A tap on a found folder chooses it at once: its path comes back, nothing more is asked, the field stays")
    func tapOnARowChooses() async throws {
        let computer = Computer(Self.tree)
        let finder = finder(computer)
        finder.type("app")
        await finder.settle()
        let hit = try #require(finder.list(start: [], machine: "Studio").groups.first?.rows.first { $0.name == "apple" })
        #expect(finder.tap(.row, on: hit) == "/srv/apple")
        await finder.settle()
        #expect(finder.text == "app")
        #expect(await computer.asked == ["app"])
    }

    @Test("A tap on a most used folder of the start list chooses it, without a question to the computer")
    func tapOnAUsedFolderChooses() async throws {
        let computer = Computer(Self.tree)
        let finder = finder(computer)
        let start = [
            RecentFolder(path: "/srv/data", lastUsedAt: Date(), group: .used), RecentFolder(path: "/srv", lastUsedAt: Date(), group: .place),
        ]
        let used = try #require(finder.list(start: start, machine: "Studio").groups.first?.rows.first)
        #expect(finder.tap(.row, on: used) == "/srv/data")
        #expect(finder.text.isEmpty)
        #expect(await computer.asked.isEmpty)
    }

    @Test("The arrow of a folder opens it and chooses nothing")
    func arrowOpens() async throws {
        let (computer, finder, app) = try await listedUnderSrv()
        #expect(finder.tap(.arrow, on: app) == nil)
        #expect(finder.text == "/srv/app/")
    }

    @Test("A folder reached by a tap that has nothing inside is not asked about again")
    func emptyTappedFolder() async throws {
        let computer = Computer(Self.tree)
        let finder = finder(computer)
        finder.type("/srv/")
        await finder.settle()
        let empty = try #require(finder.list(start: [], machine: "Studio").groups.first?.rows.first { $0.name == "empty" })
        finder.walkDown(into: empty)
        await fire(computer)
        await finder.settle()
        #expect(await computer.asked == ["/srv/", "/srv/empty/"])
        #expect(finder.list(start: [], machine: "Studio").status == .nothingFound)
    }

    @Test("A typed folder that lists nothing is looked for in its parent: missing, or there and empty")
    func typedFolderIsChecked() async {
        let computer = Computer(Self.tree)
        let finder = finder(computer)
        finder.type("/srv/gone/")
        await finder.settle()
        #expect(await computer.asked == ["/srv/gone/", "/srv/gone"])
        #expect(finder.list(start: [], machine: "Studio").status == .missingPath)
        finder.type("/srv/empty/")
        await fire(computer)
        await finder.settle()
        #expect(finder.list(start: [], machine: "Studio").status == .nothingFound)
    }

    @Test("A computer that does not answer is said in words, and clearing the field shows the start list")
    func failureAndClear() async {
        let computer = Computer(Self.tree)
        await computer.set(silent: true)
        let finder = finder(computer)
        finder.type("app")
        await finder.settle()
        #expect(finder.list(start: [], machine: "Studio").status == .failed)
        await computer.set(silent: false)
        finder.type("")
        #expect(finder.answer == nil)
        let start = [RecentFolder(path: "/srv/app", lastUsedAt: Date(), group: .used)]
        #expect(finder.list(start: start, machine: "Studio").status == .start)
        finder.type("data")
        await finder.settle()
        #expect(finder.answer?.text == "data", "after a clear the next text is asked at once again")
    }
}
