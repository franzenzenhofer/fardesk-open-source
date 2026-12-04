import XCTest

/// 186: Info in the long-press menu opens a message's details screen, at 320 pt on the demo: an own message Claude got
/// (every step with its time), a refused one (the reason moved here from the menu), and an answer (time, model, steps).
/// Every check fails the test; every step keeps its screenshot.
extension FlowTourUITests {
    private static let chat = ["-FardeskWidth", "320", "-FardeskOpenSession", "2222"]

    private func detailsRow(_ words: String) -> XCUIElement {
        app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier == 'message-details-row' AND label CONTAINS[c] %@", words)).firstMatch
    }

    private func ownBubble(_ words: String) -> XCUIElement {
        app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier == 'message-menu-own' AND label CONTAINS[c] %@", words)).firstMatch
    }

    /// Long press on the bubble, then Info; true when the details screen is up.
    private func openInfo(on bubble: XCUIElement, _ what: String) -> Bool {
        guard bubble.waitForExistence(timeout: 8) else { check(false, "186: the \(what) bubble"); return false }
        bubble.press(forDuration: 1.0)
        guard app.buttons["Info"].firstMatch.waitForExistence(timeout: 3) else { check(false, "186: Info in the menu of the \(what)"); return false }
        shot("N20 menu of the \(what)")
        app.buttons["Info"].firstMatch.tap()
        let open = element("message-details-sheet").waitForExistence(timeout: 4)
        check(open, "186: Info opens the details of the \(what)")
        return open
    }

    /// The time column of every row stays inside the screen at 320 pt.
    private func checkRowsFit(_ what: String) {
        let right = app.windows.firstMatch.frame.maxX + 1
        let rows = app.descendants(matching: .any).matching(identifier: "message-details-row").allElementsBoundByIndex
        check(rows.allSatisfy { !$0.exists || $0.frame.maxX <= right }, "186: no row of the \(what) runs off a 320 pt screen")
    }

    func testN20MessageDetails() {
        defer { failOnFailedChecks() }
        launchDemo(Self.chat)
        sendInComposer("show me the details")
        let gotIt = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'delivery-mark' AND label == 'Claude got it'"))
        check(gotIt.firstMatch.waitForExistence(timeout: 10), "186: the demo takes the message (two blue checks)")
        if openInfo(on: ownBubble("show me the details"), "own message") {
            for step in ["Queued", "Sent to the computer", "Claude got it", "Computer"] {
                check(detailsRow(step).exists, "186: the row \(step) of a message Claude got")
            }
            check(!detailsRow("not known").exists, "186: every step of a message sent from here has its time")
            checkRowsFit("own message")
            shot("N20-01 details of a message Claude got, 320 pt")
            close()
        }

        launchDemo(Self.chat + ["-FardeskRefuseFirstSend", "YES"])
        sendInComposer("please refuse me once")
        check(element("failure-badge").waitForExistence(timeout: 6), "186: the refused message fails")
        let failed = element("pending-message").descendants(matching: .any).matching(identifier: "message-menu-own").firstMatch
        if openInfo(on: failed, "failed message") {
            for words in ["Not sent", "Reason", "Last error", "Attempts", "Retry"] {
                check(detailsRow(words).exists, "186: the row \(words) of a failed message")
            }
            checkRowsFit("failed message")
            shot("N20-02 details of a failed message, 320 pt")
            close()
        }

        launchDemo(Self.chat)
        if openInfo(on: element("message-menu-answer"), "answer") {
            for words in ["Answered", "Model of the chat", "Computer", "Steps"] {
                check(detailsRow(words).exists, "186: the row \(words) of an answer")
            }
            checkRowsFit("answer")
            shot("N20-03 details of an answer, 320 pt")
            close()
        }
    }
}
