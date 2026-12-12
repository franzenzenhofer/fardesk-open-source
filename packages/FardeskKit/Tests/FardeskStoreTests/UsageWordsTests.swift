import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #381: elapsed time and token counts follow one rule in the app and in the daemon. Both test suites read this table
/// (daemon/fardeskd/test/fixtures/words/elapsed-and-tokens.json; the daemon's side is coldRule.test.ts).
struct UsageWordsTests {
    private struct Table: Decodable {
        struct Elapsed: Decodable { let seconds: Double; let short: String; let long: String; let minutes: Int }
        struct Tokens: Decodable { let count: Int; let words: String }
        let elapsed: [Elapsed]
        let tokens: [Tokens]
    }

    private static func table() throws -> Table {
        let url = RepoPaths.fixtures.appending(path: "words/elapsed-and-tokens.json")
        return try JSONDecoder().decode(Table.self, from: Data(contentsOf: url))
    }

    @Test func elapsedTimeReadsTheSameShortLongAndMinutesAsTheTable() throws {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        for row in try Self.table().elapsed {
            let start = now.addingTimeInterval(-row.seconds)
            #expect(RelativeTimeFormat.short(from: start, to: now) == row.short, "\(row.seconds) s")
            #expect(UsageLabels.idle(since: start, now: now) == row.long, "\(row.seconds) s")
            #expect(StallWords.minutes(since: start, now: now) == row.minutes, "\(row.seconds) s")
        }
    }

    @Test func tokenCountsReadTheSameAsTheTable() throws {
        for row in try Self.table().tokens {
            #expect(UsageLabels.tokens(row.count) == row.words, "\(row.count)")
        }
    }
}
