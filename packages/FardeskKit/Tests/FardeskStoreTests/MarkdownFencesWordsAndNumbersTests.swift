import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// code fences (M39), words and numbers (L19 to L23), one separator (D23).
struct MarkdownFencesWordsAndNumbersTests {
    private let endpoint = MachineEndpoint(name: "Mac", url: URL(string: "http://127.0.0.1:1")!)
    private let now = Date(timeIntervalSince1970: 10_000)
    private let utc = TimeZone(identifier: "UTC")!

    // MARK: M39

    @Test func aFencedBlockKeepsItsHashesAndPipesAsCode() {
        let text = "```\n# comment\n| a | b |\n|---|---|\n```\nreal\n# Heading"
        #expect(MarkdownBlocks.split(text) == [
            .prose("```\n# comment\n| a | b |\n|---|---|\n```\nreal"), .heading(level: 1, text: "Heading"),
        ])
    }

    @Test func aFenceClosesOnlyOnTheSameMarkWithAtLeastTheSameLength() {
        let text = "~~~swift\n```\n# still code\n~~~\n# Heading"
        #expect(MarkdownBlocks.split(text) == [.prose("~~~swift\n```\n# still code\n~~~"), .heading(level: 1, text: "Heading")])
        let long = "````\n```\n# still code\n````\n# Heading"
        #expect(MarkdownBlocks.split(long) == [.prose("````\n```\n# still code\n````"), .heading(level: 1, text: "Heading")])
    }

    @Test func spokenTextAndMarkdownBlocksShareTheFenceRule() {
        #expect(SpokenText.from(markdown: "Hello\n```swift\n# not a heading\n```\nBye") == "Hello\nBye")
        #expect(SpokenText.from(markdown: "~~~\n```\ncode\n~~~\nafter") == "after", "a tilde fence is not closed by backticks")
    }

    // MARK: L19, L20

    @Test func underTenSecondsReadsJustNowInEveryPlace() {
        var machine = MachineState(endpoint: endpoint)
        machine.restore(MachineSnapshot(machineID: endpoint.id, machine: nil, sessions: [], lastSeen: now.addingTimeInterval(-3)))
        let presentation = MachinePresentation(machine: machine, now: now)
        #expect(presentation.lastSeenLabel == "Last seen just now")
        #expect(presentation.offlineSinceLabel == "since just now")
        #expect(RelativeTimeFormat.since(from: now.addingTimeInterval(-300), to: now) == "since 5m")
    }

    @Test func tokensSwitchToMillionsBeforeTheyWouldReadAThousandK() {
        #expect(UsageLabels.tokens(999_499) == "999k")
        #expect(UsageLabels.tokens(999_500) == "1.0M")
        #expect(UsageLabels.tokens(999_999) == "1.0M")
        #expect(UsageLabels.tokens(426_000) == "426k" && UsageLabels.tokens(1_200_000) == "1.2M")
    }

    // MARK: L21

    @Test func theLiveActivityShowsTheNameTheOwnerSet() throws {
        let label: [String: any Sendable] = ["name": "My own name", "color": NSNull(), "pinned": false]
        let session = try Fixtures.session("working", overriding: ["label": label])
        #expect(LiveActivityContent(session: session, machineName: "Studio", lastToolTitle: nil).projectName == "My own name")
    }

    // MARK: L22

    @Test func aStoredLockModeThisBuildDoesNotKnowFailsClosed() throws {
        let defaults = try #require(UserDefaults(suiteName: "fardesk.test.\(UUID().uuidString)"))
        #expect(AppLockMigration.storedMode(defaults) == .off, "nothing stored: the lock was never on")
        defaults.set("afterTwoYears", forKey: AppLockMigration.modeKey)
        #expect(AppLockMigration.storedMode(defaults) == .immediately)
        #expect(AppLockMigration.storedMode(defaults).locksScreen)
    }

    @Test func hugeNumbersFromTheDaemonDoNotTrap() {
        let payload: [String: JSONValue] = [
            "inactiveSince": .number(1e300), "contextTokens": .number(1e30), "percentOfFiveHourLimit": .number(.infinity),
        ]
        #expect(!DialogPresentation.coldResumeText(payload, now: now).isEmpty)
        let nan: [String: JSONValue] = ["inactiveSince": .number(.nan), "contextTokens": .number(.nan), "percentOfFiveHourLimit": .number(.nan)]
        #expect(!DialogPresentation.coldResumeText(nan, now: now).isEmpty)
        #expect(SafeInt.clamped(.nan) == 0 && SafeInt.clamped(1e30) == Int.max && SafeInt.clamped(-1e30) == Int.min)
    }

    // MARK: L23

    @Test func aTimeOfAnEarlierDayCarriesItsDate() {
        let earlier = now.addingTimeInterval(-3 * 86_400)
        let text = OfflineReason(kind: .unknown, machineName: "Studio", lastAnswer: earlier, timeZone: utc, now: now).text
        #expect(text.contains("since 29 Dec, 02:46"))
        let sameDay = OfflineReason(kind: .unknown, machineName: "Studio", lastAnswer: now.addingTimeInterval(-300), timeZone: utc, now: now).text
        #expect(sameDay.contains("since 02:41."))
    }

    @Test func aHelperFirstSeenIdleReportsOnItsNextChange() throws {
        func helper(_ updatedAt: String) throws -> SessionSummary {
            try Fixtures.session("working", overriding: ["id": "helper", "status": "idle", "summary": "Done", "updatedAt": updatedAt])
        }
        var watch = FixItWatch(helper: SessionRef(machineID: UUID(), sessionID: "helper"))
        #expect(watch.update(with: try helper("2026-11-25T10:00:00.000Z")) == .wait)
        #expect(watch.update(with: try helper("2026-11-25T10:00:00.000Z")) == .wait, "the same list again is no news")
        #expect(watch.update(with: try helper("2026-11-25T10:05:00.000Z")) == .report("Fix it: Done"))
    }

    @Test func machinesTheOwnerNeverListedComeAfterEveryListedOneEvenWhenTheListRepeatsAName() {
        let machines = ["Alpha", "Laptop", "Studio"].map { MachineState(endpoint: Fixtures.endpoint($0)) }
        let names = MachineOrdering.sorted(machines, preferred: ["Studio", "Studio", "Laptop"]).map(\.endpoint.name)
        #expect(names == ["Studio", "Laptop", "Alpha"])
    }

    // MARK: D23

    @Test func oneSeparatorJoinsEveryLine() {
        #expect(TextSeparator.dot == " \u{00B7} ")
        #expect(FeedSymbol.separator == TextSeparator.dot)
        #expect(SessionPresentation.jobsRunning(2) == "Your turn\(TextSeparator.dot)2 jobs running")
        #expect(CoordinatorPresentation.screenSubtitle(machine: "Studio").contains("\(TextSeparator.dot)Studio"))
    }
}
