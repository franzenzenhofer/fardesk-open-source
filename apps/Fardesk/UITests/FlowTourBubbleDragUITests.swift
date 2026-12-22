import XCTest

/// Found on the owner's phone (4.46.0): a drag that began ON a bubble did not scroll the chat, only one in the margin
/// did, because the swipe to reply took every touch. Both must work from the same place on a bubble.
extension FlowTourUITests {
    func testN43ADragOnABubbleScrollsAndASidewaysOneReplies() {
        defer { failOnFailedChecks() }
        guard openLongChat() else { return }
        let answer = staticText(beginning: Self.ownLast)
        check(waitInSight(answer, seconds: 5), "N43: the last answer in sight")
        guard answer.exists else { return }

        for (place, share) in [("on the bubble", 0.5), ("in the left margin", 0.02), ("in the right margin", 0.98)] {
            let before = minY(answer)
            drag(from: share, at: 0.4, dx: 0, dy: 180)
            let after = minY(answer)
            note("N43: a drag \(place) moved the feed from \(before) to \(after)")
            check(after > before + 90, "N43: a drag that begins \(place) scrolls the chat")
            shot("N43 a drag down that began \(place), 320 pt")
            drag(from: share, at: 0.8, dx: 0, dy: -260)
            check(abs(minY(answer) - before) <= 3, "N43: the drag back \(place) shows the end again")
        }

        drag(from: 0.35, at: 0.75, dx: 130, dy: 4)
        shot("N43-04 a sideways drag on the last answer: its words are quoted above the reply field")
        check(element("composer-banner").waitForExistence(timeout: 3), "N43: a sideways drag on a bubble still replies")
    }

    /// A finger put down at these shares of the feed's width and of its height between the bar and the composer, moved
    /// without a rest and lifted; then the feed rests.
    private func drag(from x: CGFloat, at y: CGFloat, dx: CGFloat, dy: CGFloat) {
        let feed = app.scrollViews.containing(NSPredicate(format: "identifier BEGINSWITH 'message-menu'")).firstMatch.frame
        let top = Self.underTheBar
        let from = app.coordinate(withNormalizedOffset: .zero)
            .withOffset(CGVector(dx: feed.minX + feed.width * x, dy: top + (feedBottom - top) * y))
        from.press(forDuration: 0.02, thenDragTo: from.withOffset(CGVector(dx: dx, dy: dy)), withVelocity: 300, thenHoldForDuration: 0.1)
        Thread.sleep(forTimeInterval: 1)
    }
}
