import XCTest

/// Round 12 row 4.6 (192): the picture viewer closes with a drag down. The viewer is a system sheet, so the sheet's own
/// drag does it: it follows the finger, a short drag springs back, a long one closes it. No code of ours; this test keeps
/// it so (a viewer made full screen, or a sheet that refuses the drag, fails here). At 320 pt on the demo. Every check
/// fails the test; every step keeps its screenshot.
extension FlowTourUITests {
    func testN34PictureViewerClosesWithADragDown() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", "5555"])
        let thumbnail = element("attachment-thumbnail")
        guard thumbnail.waitForExistence(timeout: 10) else {
            check(false, "192: a picture in the demo chat")
            return
        }
        bringIntoSight(thumbnail)
        thumbnail.tap()
        let done = element("attachment-done")
        check(done.waitForExistence(timeout: 4), "192: a tap on the picture opens the viewer")
        shot("N34-01 the picture viewer open, 320 pt")

        let middle = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        middle.press(forDuration: 0.1, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: 50)), withVelocity: .slow, thenHoldForDuration: 0.3)
        Thread.sleep(forTimeInterval: 1)
        check(done.exists, "192: a short slow drag springs back, the viewer stays")
        shot("N34-02 after a short drag the viewer is back in place")

        middle.press(forDuration: 0.1, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: 400)), withVelocity: .fast, thenHoldForDuration: 0)
        check(waitUntilGone(done, timeout: 3), "192: a long drag down closes the viewer")
        check(thumbnail.waitForExistence(timeout: 2), "192: the chat with its picture is back")
        shot("N34-03 the viewer closed with a drag down, the chat is back")
    }
}
