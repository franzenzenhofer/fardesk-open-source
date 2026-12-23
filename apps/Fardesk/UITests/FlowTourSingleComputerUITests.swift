import XCTest

/// There is always one Coordinator (owner, 2026-12-02): with one computer and no hub it is that computer's. The demo of
/// one computer (`-FardeskDemoOneComputer YES`) lists only the Studio; the Coordinator is the first chat of the list
/// (owner, 2026-12-23), at 320 pt. Every check fails the test; every step keeps its screenshot.
extension FlowTourUITests {
    func testN39ASingleComputerShowsTheCoordinator() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320", "-FardeskDemoOneComputer", "YES"])
        let row = element("coordinator-row")
        check(row.waitForExistence(timeout: 10) && row.isHittable, "N39: the Coordinator is there without scrolling")
        let first = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'session-row-'")).firstMatch
        check(first.exists && row.frame.maxY <= first.frame.minY, "N39: it stands above every other chat")
        shot("N39-01 one computer, the Coordinator is the first chat, 320 pt")
        guard row.exists, row.isHittable else { return }
        row.tap()
        check(app.navigationBars["Coordinator"].waitForExistence(timeout: 5), "N39: the row opens the Coordinator")
        check(element("composer-field").waitForExistence(timeout: 5), "N39: the Coordinator's composer, not the words that it is off")
        shot("N39-02 the Coordinator of the one computer")
    }
}
