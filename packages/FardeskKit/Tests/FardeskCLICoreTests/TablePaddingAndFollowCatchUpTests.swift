@testable import FardeskCLICore
import FardeskFixtures
import FardeskModels
import Foundation
import Testing

/// table padding (M27), catching up after a reconnect (M38).
struct TablePaddingAndFollowCatchUpTests {
    @Test func aCellWithAnEmojiKeepsItsWholeTextAndTheColumnsStayAligned() {
        let rows = [["Fix the \u{1F41B} in parser", "x"], ["short", "y"]]
        let lines = TextTable.render(header: ["TITLE", "K"], rows: rows)
        #expect(lines[1] == "Fix the \u{1F41B} in parser  x")
        #expect(lines[2] == "short" + String(repeating: " ", count: 14 + TextTable.columnGap.count) + "y")
        #expect(TextTable.widths(of: rows) == [rows[0][0].count, 1])
    }

    @Test func aRowThatWasNotPrintedYetIsPrintedOnceAfterAReconnect() throws {
        let seenBefore = try Fixtures.activity("assistant")
        let missed = try Fixtures.activity("permissionPending")
        var progress = ActivityFollower.Progress(lastRow: FollowRowKind(seenBefore), rows: [seenBefore.id: seenBefore])
        let page = [seenBefore, missed]
        #expect(ActivityFollower.unprinted(page, progress: &progress).map(\.id) == [missed.id])
        #expect(ActivityFollower.unprinted(page, progress: &progress).isEmpty, "the next reconnect prints nothing twice")
    }
}
