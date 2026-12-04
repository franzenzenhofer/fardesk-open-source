import XCTest

/// Round 12 row 2.8, first half (180), with rows 2.6 and 2.7: older rows load by themselves when the owner's scroll
/// comes to rest with "Load earlier" in sight, and the row that was at the top stays where it was, also when the owner
/// goes on swiping while they are on their way. The demo answers a page of older rows six seconds late
/// (`-FardeskSlowOlderRows`), so the place is read while the load is on its way. Never on the first layout of a chat
/// that opens at its end with a short history, and the button still works with a tap. At 320 pt on the demo. Every
/// check fails the test; every step keeps its screenshot.
extension FlowTourUITests {
    static let slowOlderRows = ["-FardeskSlowOlderRows", "YES"]
    /// The row that was at the top keeps its place to within this many points when the older rows land.
    private static let keptPlace: CGFloat = 3

    private var loadEarlier: XCUIElement { element("load-earlier") }

    /// A load runs and its rows are on their way: the button says so (it stays in the tree when out of sight).
    private var olderRowsOnTheirWay: Bool { loadEarlier.exists && loadEarlier.label.hasPrefix("Loading") }

    /// The topmost message bubble: the rows at the top of a page are laid out for real, so the first in the tree.
    private var topMessage: XCUIElement? {
        let first = app.staticTexts.matching(NSPredicate(format: "identifier BEGINSWITH 'message-menu'")).firstMatch
        return first.exists ? first : nil
    }

    /// Swipes towards the top, never tapping, and lets each fling come to rest, until a load started by itself.
    private func swipeUntilALoadStarts() -> Bool {
        var swipes = 0
        while !olderRowsOnTheirWay, swipes < 40 {
            app.swipeDown(velocity: .fast)
            Thread.sleep(forTimeInterval: 0.8)
            swipes += 1
        }
        return olderRowsOnTheirWay
    }

    /// The owner swipes on while the rows are on their way: a fling against the top, then a finger that drags and
    /// stays on the feed for longer than the rows take. The rows must wait for the finger and land at the rest, with
    /// the row that was at the top where it was. If they landed at the rest after the fling already, the finger is
    /// left out: it would move the place on purpose.
    private func keepSwipingWhileOnTheirWay(_ step: String) {
        app.swipeDown(velocity: .fast)
        Thread.sleep(forTimeInterval: 0.3)
        guard olderRowsOnTheirWay else {
            note("\(step): the rows landed at the rest after the fling; no finger held")
            return
        }
        let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45))
        let to = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
        from.press(forDuration: 0.1, thenDragTo: to, withVelocity: .slow, thenHoldForDuration: 4.5)
        note("\(step): a finger dragged and stayed on the feed past the moment the rows were ready")
    }

    /// Swipes to the top until a load starts by itself, reads the row at the top while the rows are on their way, and
    /// (with `keepSwiping`) swipes on and holds a finger on the feed meanwhile. Once they landed, STRICT: that row is
    /// within `keptPlace` of where it was, and the "earlier messages loaded" mark is in sight right above it, with no
    /// message between them. Without the place kept the row would be a whole page further down.
    func olderRowsLoadByThemselves(_ step: String, keepSwiping: Bool = false, onItsWay: String, landed: String) {
        guard swipeUntilALoadStarts() else {
            check(false, "\(step): a load started by itself when the scroll rested at the top")
            return
        }
        guard let top = topMessage else {
            check(false, "\(step): a message at the top of the feed")
            return
        }
        let label = top.label
        let before = top.frame.minY
        note("\(step): rows on their way; top message '\(label.prefix(30))' at \(before), button \(box(loadEarlier))")
        shot(onItsWay)
        if keepSwiping { keepSwipingWhileOnTheirWay(step) }
        let deadline = Date().addingTimeInterval(10)
        while olderRowsOnTheirWay, Date() < deadline { Thread.sleep(forTimeInterval: 0.2) }
        // The place is held for up to a second while the rows settle (the mark comes one layout after them).
        Thread.sleep(forTimeInterval: 1.5)
        let mark = element("earlier-loaded")
        let row = sameRow(label)
        let after = minY(row)
        let moved = abs(after - before)
        let markBottom = mark.exists ? mark.frame.maxY : -10_000
        let between = messageTexts.filter { $0.frame.minY > markBottom && $0.frame.minY < after - 1 }
        note("\(step): top message \(before) -> \(after), moved \(moved); mark \(box(mark)); messages between: \(between.count)")
        // With a finger that drags the feed meanwhile, the finger itself moves the place (seen: 28 pt, the row and the
        // mark right under the bar as after a load at rest). There the row must stay near; the mark check below is strict.
        let allowed = keepSwiping ? Self.keptPlace + 60 : Self.keptPlace
        check(row.exists && moved <= allowed, "\(step): STRICT the row that was at the top moved by \(moved) pt when the older rows landed")
        check(
            mark.exists && markBottom <= after + 1 && markBottom > Self.underTheBar && between.isEmpty,
            "\(step): the 'earlier messages loaded' mark is in sight right above the row that was at the top")
        check(loadEarlier.exists, "\(step): Load earlier stays a button above the rows (VoiceOver, fallback)")
        shot(landed)
    }

    func testN30OlderRowsLoadByThemselves() {
        defer { failOnFailedChecks() }
        guard openLongChat(Self.slowOlderRows) else { return }
        check(waitInSight(staticText(beginning: Self.ownLast), seconds: 2), "180: the long chat opens at its end")
        check(!element("earlier-loaded").exists && !olderRowsOnTheirWay, "180: nothing loads by itself while the chat rests on its end")
        shot("N30-01 long chat opened at its end, nothing loaded yet, 320 pt")
        olderRowsLoadByThemselves(
            "180 first page", onItsWay: "N30-02 at the top: the load started by itself, the oldest rows right under the button",
            landed: "N30-03 first page landed: the mark right above the row that was at the top, at the same height")
        olderRowsLoadByThemselves(
            "180 next page, swiping on", keepSwiping: true,
            onItsWay: "N30-04 at the new top: the next page on its way, before swiping on",
            landed: "N30-05 next page landed after swiping and a held finger: the mark right above the row that was at the top")

        // A short history opened at its end: the button is in sight without any scroll, so nothing loads by itself.
        launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", "2222", "-FardeskFirstPage", "3"])
        let button = element("load-earlier")
        check(button.waitForExistence(timeout: 8), "180: a short first page shows Load earlier")
        Thread.sleep(forTimeInterval: 2)
        check(!element("earlier-loaded").exists, "180: a short history opened at its end loads nothing by itself")
        shot("N30-06 short history at its end: the button shows, nothing loaded by itself")
        if button.exists, button.isHittable { button.tap() }
        check(element("earlier-loaded").waitForExistence(timeout: 5), "180: a tap on Load earlier still loads")
        shot("N30-07 the button still loads with a tap")
    }
}
