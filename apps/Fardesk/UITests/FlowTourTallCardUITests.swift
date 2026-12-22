import XCTest

/// Found on the owner's phone (2026-12-22, 320 pt): a tall question card was answered at its end, the card left, and the
/// chat was blank until the owner scrolled. A card is part of the scrolled content, so the content gets shorter under a
/// screen that stands at its end: the screen must come back to the new end by itself.
extension FlowTourUITests {
    func testN42AnsweringATallCardKeepsTheChatInSight() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", "7777"])
        let card = element("question-card")
        guard card.waitForExistence(timeout: 8) else { return check(false, "N42: the question card") }
        app.swipeDown()
        app.swipeUp()
        let sendAnswers = element("question-send-answers")
        for option in ["Send", "Blog"] {
            let button = card.buttons[option].firstMatch
            check(button.exists, "N42: the answer \(option)")
            if button.exists { button.tap() }
        }
        for _ in 0..<6 where !(sendAnswers.exists && sendAnswers.isHittable) { app.swipeUp() }
        app.swipeUp()
        shot("N42-01 the tall card at its end, answers chosen, 320 pt")
        guard sendAnswers.exists, sendAnswers.isEnabled, sendAnswers.isHittable else { return check(false, "N42: Send answers in reach") }
        sendAnswers.tap()
        check(card.waitForNonExistence(timeout: 6), "N42: the answered card leaves")
        Thread.sleep(forTimeInterval: 1.5)
        shot("N42-02 after Send answers: the chat's last rows are in sight without a scroll")
        let inRoom = messageTexts.filter { $0.frame.maxY > Self.underTheBar && $0.frame.minY < feedBottom }
        note("N42: messages in sight after the answer: \(inRoom.count) of \(messageTexts.count)")
        check(!inRoom.isEmpty, "N42: a message is in sight after the card left")
    }
}
