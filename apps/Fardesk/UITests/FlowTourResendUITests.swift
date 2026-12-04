import XCTest

/// 241: a long press on an own bubble the chat already has offers Resend, which sends the same words again as a new
/// bubble; an answer's menu has no Resend. At 320 pt on the demo. Every check fails the test; every step keeps its
/// screenshot.
extension FlowTourUITests {
    private func ownBubbles(_ words: String) -> XCUIElementQuery {
        app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier == 'message-menu-own' AND label CONTAINS[c] %@", words))
    }

    /// Closes an open long-press menu with a tap above it.
    private func closeMenu() {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)).tap()
        Thread.sleep(forTimeInterval: 0.8)
    }

    func testN24ResendFromTheMessageMenu() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", "2222"])
        let words = "send this once more"
        sendInComposer(words)
        let gotIt = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'delivery-mark' AND label == 'Claude got it'"))
        check(gotIt.firstMatch.waitForExistence(timeout: 10), "241: the demo takes the message (two blue checks)")

        let own = ownBubbles(words).firstMatch
        if own.waitForExistence(timeout: 8) {
            own.press(forDuration: 1.0)
            let resend = app.buttons["Resend"].firstMatch
            check(resend.waitForExistence(timeout: 3), "241: Resend in the menu of an own message")
            shot("N24-01 menu of an own message with Resend, 320 pt")
            if resend.exists {
                resend.tap()
                let deadline = Date().addingTimeInterval(8)
                while ownBubbles(words).count < 2, Date() < deadline { Thread.sleep(forTimeInterval: 0.2) }
                check(ownBubbles(words).count >= 2, "241: Resend shows the same words as a new bubble")
                shot("N24-02 the message sent again")
            } else {
                closeMenu()
            }
        } else {
            check(false, "241: the own bubble")
        }

        let answer = element("message-menu-answer")
        if answer.waitForExistence(timeout: 8) {
            answer.press(forDuration: 1.0)
            check(app.buttons["Copy"].firstMatch.waitForExistence(timeout: 3), "241: the menu of an answer opens")
            check(!app.buttons["Resend"].firstMatch.exists, "241: no Resend in the menu of an answer")
            shot("N24-03 menu of an answer without Resend, 320 pt")
            closeMenu()
        } else {
            check(false, "241: the answer bubble")
        }
    }

    /// 241, with a picture (owner, 2026-12-01: "if we had an image attached the image gets also sent along"): Resend on
    /// an own message that has a picture sends the same words and the same picture as a new message.
    func testN36ResendSendsThePictureAlong() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", "5555"])
        let words = "Here is the hero draft"
        let pictures = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'attachment-thumbnail' OR identifier == 'attachment-blur'"))
        let own = ownBubbles(words).firstMatch
        guard own.waitForExistence(timeout: 10) else { return check(false, "241: the own message with a picture is in the demo chat") }
        bringIntoSight(own)
        _ = pictures.firstMatch.waitForExistence(timeout: 10)
        let picturesBefore = pictures.count
        check(picturesBefore >= 1, "241: the message has its picture (\(picturesBefore))")
        shot("N36-01 the own message with its picture, 320 pt")
        own.press(forDuration: 1.0)
        let resend = app.buttons["Resend"].firstMatch
        guard resend.waitForExistence(timeout: 3) else { closeMenu(); return check(false, "241: Resend in the menu of a message with a picture") }
        shot("N36-02 the menu with Resend")
        resend.tap()
        let deadline = Date().addingTimeInterval(12)
        while ownBubbles(words).count < 2 || pictures.count <= picturesBefore, Date() < deadline { Thread.sleep(forTimeInterval: 0.3) }
        check(ownBubbles(words).count >= 2, "241: the same words are sent again as a new bubble (\(ownBubbles(words).count))")
        check(pictures.count > picturesBefore, "241: the picture is sent along: one more picture in the chat (\(pictures.count) after \(picturesBefore))")
        check(!app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Sent without'")).firstMatch.exists, "241: nothing was left out")
        for _ in 0..<3 { app.swipeUp() }
        shot("N36-03 the message sent again with its picture")
    }
}
