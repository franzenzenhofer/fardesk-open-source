import XCTest

/// Round 12 row 2.8 (180), with rows 2.6 and 2.7: older rows load by themselves while the owner reads within three screens
/// of the oldest loaded row, before "Load earlier" is in sight, and the row being read stays where it was; the owner may go
/// on swiping while they are on their way. The demo answers a page of older rows six seconds late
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

    /// The messages in the tree with their frames, read in one go: asking each element would take longer than the rows
    /// are on their way.
    private func messagesNow() -> [(label: String, frame: CGRect)] {
        guard let tree = try? app.snapshot() else { return [] }
        var found: [(label: String, frame: CGRect)] = []
        var open: [any XCUIElementSnapshot] = [tree]
        while let next = open.popLast() {
            if next.elementType == .staticText, next.identifier.hasPrefix("message-menu") { found.append((next.label, next.frame)) }
            open.append(contentsOf: next.children)
        }
        return found
    }

    /// The message being read: in sight, and no other message has its words. An answer taller than the screen starts
    /// above the bar: its top edge is measured all the same.
    private func messageInSight() -> (label: String, frame: CGRect)? {
        let all = messagesNow()
        let bottom = feedBottom
        return all.filter { row in
            row.frame.maxY > Self.underTheBar && row.frame.minY < bottom - 20 && all.filter { $0.label == row.label }.count == 1
        }
        .min { $0.frame.minY < $1.frame.minY }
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

    /// Swipes up the history until a load starts by itself and reads the message in sight while the rows are on their way.
    /// Once they landed, STRICT: that message is within `keptPlace` of where it was. With `keepSwiping` the owner's finger
    /// moves the feed meanwhile: then a message must be in sight at the end, the feed is never left blank.
    func olderRowsLoadByThemselves(_ step: String, keepSwiping: Bool = false, onItsWay: String, landed: String) {
        guard swipeUntilALoadStarts() else {
            check(false, "\(step): a load started by itself while reading up the history")
            return
        }
        guard let read = messageInSight() else {
            check(false, "\(step): a message in sight while the rows are on their way")
            return
        }
        check(olderRowsOnTheirWay, "\(step): the message was read before the rows landed")
        note("\(step): rows on their way; reading '\(read.label.prefix(30))' at \(read.frame.minY), button \(box(loadEarlier))")
        shot(onItsWay)
        if keepSwiping { keepSwipingWhileOnTheirWay(step) }
        let deadline = Date().addingTimeInterval(12)
        while olderRowsOnTheirWay, Date() < deadline { Thread.sleep(forTimeInterval: 0.2) }
        // The place is held for up to a second while the rows settle (the mark comes one layout after them).
        Thread.sleep(forTimeInterval: 1.5)
        check(element("earlier-loaded").exists, "\(step): the 'earlier messages loaded' mark stands above the rows that were there")
        check(loadEarlier.exists, "\(step): Load earlier stays a button above the rows (VoiceOver, fallback)")
        if keepSwiping {
            check(messageInSight() != nil, "\(step): a message is in sight after swiping on")
        } else {
            let after = messagesNow().first { $0.label == read.label }?.frame.minY ?? -10_000
            let moved = abs(after - read.frame.minY)
            note("\(step): the message being read \(read.frame.minY) -> \(after), moved \(moved)")
            check(moved <= Self.keptPlace, "\(step): STRICT the message being read moved by \(moved) pt when the older rows landed")
        }
        shot(landed)
    }

    func testN30OlderRowsLoadByThemselves() {
        defer { failOnFailedChecks() }
        guard openLongChat(Self.slowOlderRows) else { return }
        check(waitInSight(staticText(beginning: Self.ownLast), seconds: 2), "180: the long chat opens at its end")
        check(!element("earlier-loaded").exists && !olderRowsOnTheirWay, "180: nothing loads by itself while the chat rests on its end")
        shot("N30-01 long chat opened at its end, nothing loaded yet, 320 pt")
        olderRowsLoadByThemselves(
            "180 first page", onItsWay: "N30-02 reading up the history: the load started by itself",
            landed: "N30-03 first page landed: the message being read at the same height")
        olderRowsLoadByThemselves(
            "180 next page, swiping on", keepSwiping: true,
            onItsWay: "N30-04 further up: the next page on its way, before swiping on",
            landed: "N30-05 next page landed after swiping and a held finger: messages in sight")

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
