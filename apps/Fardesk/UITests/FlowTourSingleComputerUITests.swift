import XCTest

/// There is always one Coordinator (owner, 2026-12-02): with one computer and no hub it is that computer's. The demo of
/// one computer (`-FardeskDemoOneComputer YES`) lists only the Studio; the Coordinator's button is black, its row sits at
/// the end of the list and opens the Coordinator, at 320 pt. Every check fails the test; every step keeps its screenshot.
extension FlowTourUITests {
    func testN39ASingleComputerShowsTheCoordinator() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320", "-FardeskDemoOneComputer", "YES"])
        let button = element("coordinator-button")
        check(button.waitForExistence(timeout: 10), "N39: the Coordinator button")
        check(button.value as? String == "Available", "N39: the button says the Coordinator is there, says \(String(describing: button.value))")
        shot("N39-01 one computer, the list with the Coordinator button, 320 pt")
        let row = element("coordinator-row")
        for _ in 0..<8 where !(row.exists && row.isHittable) { app.swipeUp() }
        check(row.exists && row.isHittable, "N39: the Coordinator row at the end of the list")
        shot("N39-02 the Coordinator row at the end of the list")
        guard row.exists, row.isHittable else { return }
        row.tap()
        check(app.navigationBars["Coordinator"].waitForExistence(timeout: 5), "N39: the row opens the Coordinator")
        check(element("composer-field").waitForExistence(timeout: 5), "N39: the Coordinator's composer, not the words that it is off")
        shot("N39-03 the Coordinator of the one computer")
    }
}
