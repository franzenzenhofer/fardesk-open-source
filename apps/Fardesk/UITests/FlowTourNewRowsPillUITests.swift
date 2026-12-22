import XCTest

/// Round 12 row 2.10, part (182): while the owner reads further up, the pill says how many rows arrived at the end
/// ("1 new", "3 new", "99+ new"); a tap goes to the end, and the pill is gone there. The long demo chat at 320 pt; the
/// demo answers "late row please" ten seconds late, so the row arrives while the feed is scrolled up. Every check fails
/// the test; every step keeps its screenshot.
extension FlowTourUITests {
    func testN33NewRowsPillCounts() {
        defer { failOnFailedChecks() }
        guard openLongChat(), send("late row please") else { return }
        closeKeyboard()
        for _ in 0..<3 { app.swipeDown() }
        let pill = element("new-activity")
        guard pill.waitForExistence(timeout: 16) else {
            check(false, "182: the pill shows when a row arrives while reading further up")
            return
        }
        let words = pill.label
        let count = Int(words.prefix { $0.isNumber }) ?? 0
        note("182: pill says '\(words)'")
        check(words.range(of: #"^[0-9]+\+? new$"#, options: .regularExpression) != nil && count >= 1,
              "182: the pill names how many rows are new ('\(words)')")
        shot("N33-01 scrolled up, the pill says how many rows are new, 320 pt")
        // On the rim, not in the centre: a thumb lands there, and a centre tap hid the fault of #215.
        let capsule = pill.frame.insetBy(dx: Self.newReach, dy: Self.newReach)
        note("215: pill tap area \(pill.frame), visible capsule \(capsule)")
        check(pill.frame.height >= 44, "215: the pill's tap area is at least 44 pt high, is \(pill.frame.height)")
        tapScreen(CGPoint(x: capsule.minX + 6, y: capsule.midY))
        check(waitInSight(staticText(beginning: Self.lateRow), seconds: 2), "182: a tap on the pill's rim shows the newest row")
        check(waitUntilGone(pill, timeout: 2), "182: at the end the pill is gone")
        shot("N33-02 the pill brought the end back and is gone")
    }
}
