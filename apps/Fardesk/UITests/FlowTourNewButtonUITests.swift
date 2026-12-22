import XCTest

/// #215: New floats over the chat rows, so a thumb on its rim must open New and never the chat behind it. A test tap goes
/// to the centre of an element; this one taps where a thumb lands. Every check fails the test.
extension FlowTourUITests {
    /// The tap area of a floating button reaches this far beyond the visible capsule (`FloatingButtonStyle.reach` in the app).
    static let newReach: CGFloat = 8

    func tapScreen(_ point: CGPoint) {
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: point.x, dy: point.y)).tap()
    }

    private var chatIsOpen: Bool { element("session-actions").exists || element("composer-field").exists }

    func testN15NewButtonRim() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320"])
        let button = element("new-session-button")
        guard button.waitForExistence(timeout: 8) else { return check(false, "N15: the New button") }
        let capsule = button.frame.insetBy(dx: Self.newReach, dy: Self.newReach)
        note("N15 New: tap area \(button.frame), visible capsule \(capsule)")
        check(capsule.height >= 56 && capsule.width >= 112, "N15: New is at least 56 by 112 pt, is \(capsule.size)")
        shot("N15-01 New at 320 pt over the rows")
        let points = [
            ("centre", CGPoint(x: capsule.midX, y: capsule.midY)),
            ("left rim", CGPoint(x: capsule.minX + 6, y: capsule.midY)),
            ("right rim", CGPoint(x: capsule.maxX - 6, y: capsule.midY)),
            ("top rim", CGPoint(x: capsule.midX, y: capsule.minY + 6)),
            ("bottom rim", CGPoint(x: capsule.midX, y: capsule.maxY - 6)),
        ]
        for (name, point) in points {
            tapScreen(point)
            let opened = element("start-session-button").waitForExistence(timeout: 4)
            check(opened, "N15: a tap on the \(name) of New opens New")
            check(!chatIsOpen, "N15: a tap on the \(name) of New opens no chat")
            // Without a sheet, close() taps the first button of the bar: its open menu would swallow the next tap.
            if opened { close() }
            _ = element("new-session-button").waitForExistence(timeout: 4)
        }
        // Just outside the capsule, in the strip New floats in: New (its reach) or nothing, never the chat behind it.
        tapScreen(CGPoint(x: capsule.minX - 6, y: capsule.midY))
        Thread.sleep(forTimeInterval: 1)
        check(!chatIsOpen, "N15: a tap 6 pt left of New opens no chat")
        shot("N15-02 after a tap 6 pt outside New")
        if element("start-session-button").exists { close() }
    }

    /// #580: the strip beside New belongs to the list. A swipe that starts there scrolls, a tap on a row there opens its chat.
    func testN44TheListWorksBesideNew() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320"])
        let button = element("new-session-button")
        guard button.waitForExistence(timeout: 8), rows.firstMatch.waitForExistence(timeout: 8) else {
            return check(false, "N44: New and the chat rows")
        }
        let beside = CGPoint(x: app.windows.firstMatch.frame.minX + 60, y: button.frame.midY)
        let row = rows.element(boundBy: 0)
        let before = row.frame.minY
        let start = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: beside.x, dy: beside.y))
        start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -150)))
        Thread.sleep(forTimeInterval: 1)
        let moved = !row.exists || before - row.frame.minY > 60
        check(moved, "N44: a swipe that starts beside New scrolls the list")
        shot("N44-01 the list after a swipe that started beside New")
        for _ in 0..<6 where rowBehind(beside) == nil { app.swipeUp(velocity: .slow) }
        guard rowBehind(beside) != nil else { return check(false, "N44: a chat row lies beside New") }
        tapScreen(beside)
        check(element("session-title").waitForExistence(timeout: 6), "N44: a tap on the row beside New opens its chat")
        shot("N44-02 the chat of the row beside New")
    }

    private func rowBehind(_ point: CGPoint) -> CGRect? {
        rows.allElementsBoundByIndex.map(\.frame).first { $0.insetBy(dx: 0, dy: 12).contains(point) }
    }
}
