import FardeskClient
import FardeskModels
import Foundation
import Testing
@testable import FardeskDemo

/// The long demo chat for the scroll tests: real fixture, real decoder, real paging (no mocks).
struct DemoLongChatTests {
    private static let rows = 120

    private func yourTurn(_ world: DemoWorld) async throws -> (any FardeskService, SessionSummary) {
        for machine in world.machines {
            let service = try world.service(for: machine.id)
            if let found = try await service.sessions().first(where: { $0.id.hasPrefix(DemoLongChat.sessionPrefix) }) {
                return (service, found)
            }
        }
        throw DemoError.fixtureInvalid("no 2222 chat")
    }

    private func all(_ service: any FardeskService, _ id: String) async throws -> [Activity] {
        var pages: [[Activity]] = []
        var cursor: String?
        repeat {
            let page = try await service.activity(sessionID: id, before: cursor, limit: 50)
            pages.insert(page.items, at: 0)
            cursor = page.nextBefore
        } while cursor != nil
        return pages.flatMap { $0 }
    }

    private func text(_ row: Activity) -> String? {
        switch row {
        case .user(let r): r.text
        case .assistant(let r): r.text
        default: nil
        }
    }

    @Test func generatedRowsAreCountedUniqueAndIncreasing() throws {
        let newest = Date(timeIntervalSince1970: 2_000_000)
        let rows = try DemoLongChat.activities(count: Self.rows, before: newest)
        #expect(rows.count == Self.rows)
        #expect(Set(rows.map(\.id)).count == Self.rows)
        let times = try rows.map(DemoLongChat.timestamp(of:))
        #expect(zip(times, times.dropFirst()).allSatisfy { $0 < $1 })
        #expect(try #require(times.last) < newest)
        #expect(rows.compactMap(text).first { $0 == DemoLongChat.startMarker } != nil)
        #expect(rows.compactMap(text).last == DemoLongChat.endMarker)
        #expect(rows.compactMap(text).contains { $0.hasPrefix("## ") && $0.split(separator: "\n").count >= 12 }, "long markdown answers")
        let rich = rows.compactMap(text).filter { $0.hasPrefix("# Totals of answer") }
        #expect(rich.count >= 5, "answers for the row measurer: \(rich.count)")
        let one = try #require(rich.first)
        for part in ["| File |", "`report-", "**1,204.50**", "```swift", "🎉", "https://example.com/reports/", "### "] {
            #expect(one.contains(part), "a rich answer holds \(part)")
        }
        #expect(rows.compactMap(text).contains { $0.contains("https://") && $0.contains("👍") }, "owner rows with an address and an emoji")
    }

    @Test func theRowsAreMixedOwnerAnswerAndToolSteps() throws {
        let rows = try DemoLongChat.activities(count: Self.rows, before: Date())
        let kinds = Set((0..<Self.rows).map { DemoLongChat.kind(index: $0, count: Self.rows) })
        #expect(kinds == [.owner, .answer, .tool])
        #expect(rows.count == Self.rows)
    }

    @Test func theChatPagesNewestFirstAndReachesTheStartMarker() async throws {
        let world = try DemoWorld(replyDelay: .milliseconds(20), longChatRows: Self.rows)
        let (service, summary) = try await yourTurn(world)
        let newest = try await service.activity(sessionID: summary.id, before: nil, limit: 50)
        #expect(newest.items.count == 50)
        #expect(newest.items.last.flatMap(text)?.hasPrefix("Fixed.") == true, "the newest page ends with the demo's own last row")
        #expect(newest.nextBefore != nil)
        let everything = try await all(service, summary.id)
        #expect(everything.count == Self.rows + 6)
        #expect(Set(everything.map(\.id)).count == everything.count)
        #expect(everything.compactMap(text).first { $0 == DemoLongChat.startMarker } != nil)
        #expect(everything.compactMap(text).contains(DemoLongChat.endMarker))
    }

    @Test func theShippedDemoIsUnchangedWithoutTheArgument() async throws {
        let plain = try DemoWorld(replyDelay: .milliseconds(20))
        let zero = try DemoWorld(replyDelay: .milliseconds(20), longChatRows: 0)
        let (plainService, plainSummary) = try await yourTurn(plain)
        let (zeroService, zeroSummary) = try await yourTurn(zero)
        #expect(plainSummary.id == zeroSummary.id)
        let before = try await all(plainService, plainSummary.id)
        let after = try await all(zeroService, zeroSummary.id)
        #expect(before.map(\.id) == after.map(\.id))
        #expect(before.count == 6)
        #expect(!before.map(\.id).contains { $0.hasPrefix("long-") })
    }
}
