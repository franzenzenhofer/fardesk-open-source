import XCTest

/// Ticket 248: a working chat shows one moving sign of work, and the running step's words once. The demo's "run a long
/// step please" starts a step that runs for minutes. While that step is the chat's last row, its row turns its spinner
/// and names the step, with no dots. A message written meanwhile lies below the step: the row then shows its count
/// alone, and the dots name the step. At 320 pt on the demo's working chat. Every check fails the test; every step keeps
/// its screenshot.
extension FlowTourUITests {
    private static let runningStepTitle = "Running swift test"

    /// The elements whose words name the running step.
    private var stepWords: XCUIElementQuery {
        // Only the two signs themselves are counted: a plain search by label also finds the cell around each of them
        // (it counted 2 for one line of words on the first simulator run).
        app.descendants(matching: .any).matching(NSPredicate(
            format: "label CONTAINS %@ AND (identifier == 'steps-row' OR identifier == 'steps-live' OR identifier == 'working-line')", Self.runningStepTitle))
    }

    /// Sends from the composer and taps above it, so the keyboard goes and the end of the feed is in sight.
    private func sendAndCloseKeyboard(_ text: String) {
        sendInComposer(text)
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.25)).tap()
        Thread.sleep(forTimeInterval: 0.6)
    }

    func testN35OneWorkingSign() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", "1111"])
        sendAndCloseKeyboard("run a long step please")
        let live = element("steps-live")
        let dots = element("working-line")
        check(live.waitForExistence(timeout: 8), "248: the running step at the end turns its spinner and names the step")
        check(!dots.exists, "248: no dots next to a live steps row")
        check(stepWords.count == 1, "248: the step's words show once before the send (\(stepWords.count))")
        note("248 before: steps live = \(live.exists), dots = \(dots.exists), step words \(stepWords.count)")
        shot("N35-01 the step is the last row: spinner and step name, no dots, 320 pt")

        sendAndCloseKeyboard("and this too, please")
        check(dots.waitForExistence(timeout: 8), "248: with a message below the step the dots show")
        check(waitUntilGone(live, timeout: 3), "248: with a message below it the steps row stops its spinner")
        check(element("steps-row").exists, "248: the steps row stays, with its count")
        check(dots.label.contains(Self.runningStepTitle), "248: the dots name the step ('\(dots.label)')")
        check(stepWords.count == 1, "248: the step's words show once after the send (\(stepWords.count))")
        note("248 after: steps row '\(element("steps-row").label)', dots '\(dots.label)', step words \(stepWords.count)")
        shot("N35-02 a message below the step: the row shows its count, the dots name the step")
    }
}
