@testable import FardeskCLICore
import FardeskModels
import Foundation
import Testing

/// #490: `--all` stops at the first paging cursor it has seen before, however many pages back that was.
struct ActivityPagingTests {
    private struct RanOn: Error {}

    /// Reads pages by cursor; `cursors[n]` is what page n names as the one before it. Fails after 20 reads, so a
    /// paging that never ends fails the test instead of hanging it.
    private func rows(_ cursors: [String: String?], from start: String? = nil) async throws -> [Activity] {
        var reads = 0
        return try await ActivityPaging.rows(before: start, all: true) { cursor in
            reads += 1
            if reads > 20 { throw RanOn() }
            let key = cursor ?? "newest"
            let next = (cursors[key] ?? nil).map { #""\#($0)""# } ?? "null"
            let json = #"{"items":[{"kind":"assistant","id":"\#(key)","ts":"2027-01-15T08:00:00.000Z","text":"\#(key)"}],"nextBefore":\#(next)}"#
            return try FardeskJSON.makeDecoder().decode(ActivityPage.self, from: Data(json.utf8))
        }
    }

    @Test func aLongHistoryReturnsEveryRowOnceOldestFirst() async throws {
        let rows = try await rows(["newest": "a", "a": "b", "b": "c", "c": nil])
        #expect(rows.map(\.id) == ["c", "b", "a", "newest"])
    }

    @Test(arguments: [
        ["newest": "a", "a": "a"],
        ["newest": "a", "a": "b", "b": "a"],
        ["newest": "a", "a": "b", "b": "c", "c": "d", "d": "b"],
    ])
    func aCursorSeenBeforeEndsWithAnError(_ cursors: [String: String]) async throws {
        await #expect(throws: CLIError.self) { try await rows(cursors) }
    }

    @Test func theCursorTheCallerStartsWithCountsAsSeen() async throws {
        await #expect(throws: CLIError.self) { try await rows(["a": "b", "b": "a"], from: "a") }
    }
}
