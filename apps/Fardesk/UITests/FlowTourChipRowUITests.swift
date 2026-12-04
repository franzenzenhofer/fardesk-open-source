import XCTest

/// The chip row at the top of the list (owner, 2026-12-03: "make this a scrollable to the right one line again"): one
/// line, the first chip in sight, a sideways swipe brings the last one in; each chip shows its system's logo in place of
/// the dot (the pictures show it). A tap on the grey chip of an offline computer shows its section, whose header says why.
/// #259: under the home filter Work a computer without a chat in Work says so in one line under its header.
extension FlowTourUITests {
    /// The demo world's computers: the key `-FardeskDemoComputers` takes, and the name the chip shows.
    private static let demoNames = ["studio": "Studio", "laptop": "Laptop", "server": "Build server", "slow": "Busy Mini",
                                    "notontailscale": "Sleepy iMac", "notreachable": "Travel Laptop", "daemondown": "Home server",
                                    "refused": "Old Laptop", "unknown": "New Studio"]
    private static let fourKeys = ["studio", "laptop", "notontailscale", "notreachable"]
    private static let wholeDemo = Array(demoNames.values)

    /// The chip is there, hittable, and lies wholly inside the app's width (`-FardeskWidth` centres the app in the window).
    private func chipInSight(_ name: String, width: CGFloat) -> Bool {
        let chip = element("toc-chip-\(name)")
        guard chip.waitForExistence(timeout: 8), chip.isHittable else { return false }
        let window = app.windows.firstMatch.frame
        let left = window.midX - min(width, window.width) / 2
        return chip.frame.minX >= left - 1 && chip.frame.maxX <= left + min(width, window.width) + 1 && chip.frame.maxY <= window.maxY
    }

    func testN40TheChipsStandInOneLineThatScrolls() {
        defer { failOnFailedChecks() }
        for width in [320, 390] {
            launchDemo(["-FardeskWidth", "\(width)"])
            let chips = Self.wholeDemo.map { element("toc-chip-\($0)") }
            check(chips[0].waitForExistence(timeout: 8), "N40 \(width) pt: the chip row is there")
            let byX = Self.wholeDemo.filter { element("toc-chip-\($0)").exists }.sorted { element("toc-chip-\($0)").frame.minX < element("toc-chip-\($1)").frame.minX }
            guard let firstName = byX.first, let lastName = byX.last, byX.count == Self.wholeDemo.count else {
                check(false, "N40 \(width) pt: every computer has a chip, found \(byX)"); continue
            }
            let first = element("toc-chip-\(firstName)")
            check(chipInSight(firstName, width: CGFloat(width)), "N40 \(width) pt: the first computer's chip is in sight")
            let tops = Set(chips.filter(\.exists).map { Int($0.frame.minY.rounded()) })
            check(tops.count == 1, "N40 \(width) pt: every chip stands in one line, tops \(tops.sorted())")
            check(rows.count > 0 && rows.firstMatch.isHittable, "N40 \(width) pt: a chat row is on the first screen")
            shot("N40-\(width)-start the chip row at \(width) pt, first chips with their logos")
            let row = element("toc-chip-row")
            let last = element("toc-chip-\(lastName)")
            for _ in 0..<6 where !chipInSight(lastName, width: CGFloat(width)) { row.swipeLeft() }
            check(chipInSight(lastName, width: CGFloat(width)), "N40 \(width) pt: a sideways swipe brings the last chip in sight")
            check(last.frame.minY.rounded() == first.frame.minY.rounded(), "N40 \(width) pt: still one line after the swipe")
            shot("N40-\(width)-end the chip row at \(width) pt, scrolled to the end")
        }
        // The grey chip of an offline computer: its section comes into sight, and its header says why.
        launchDemo(["-FardeskWidth", "320", "-FardeskDemoComputers", Self.fourKeys.joined(separator: ",")])
        let sleepy = element("toc-chip-Sleepy iMac")
        check(sleepy.waitForExistence(timeout: 8) && sleepy.label == "Sleepy iMac, Offline", "N40: the offline chip says 'Offline', says '\(sleepy.label)'")
        for _ in 0..<4 where sleepy.exists && !sleepy.isHittable { element("toc-chip-row").swipeLeft() }
        guard sleepy.exists, sleepy.isHittable else { check(false, "N40: the offline chip can be tapped"); return }
        sleepy.tap()
        let reason = element("offline-reason-Sleepy iMac")
        check(reason.waitForExistence(timeout: 5) && reason.isHittable, "N40: after the tap the offline computer's header says why")
        shot("N40-05 the offline computer's section after a tap on its chip")
    }

    func testN41AFilteredOutComputerSaysSo() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320"])
        guard tap(id: "home-filter-menu"), tap(label: "Work") else { check(false, "N41: the filter Work can be chosen"); return }
        // The first computer of the demo (Build server) has no chat in Work; the computers further down lie below the
        // first screen, where a List has not built them yet, so the line is looked for wherever it is in sight.
        let line = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'filter-hides-chats-'")).firstMatch
        check(line.waitForExistence(timeout: 6) && line.isHittable, "N41: under Work a computer without a chat in Work says so")
        check(line.label == "No chats in Work", "N41: the line reads 'No chats in Work', reads '\(line.label)'")
        check(!element("filter-hides-chats-Studio").exists, "N41: the Studio, which has a chat in Work, shows it and no such line")
        // The Studio comes after the computers without a chat in Work: its row lies below the first screen at 320 pt.
        for _ in 0..<4 where !(rows.firstMatch.exists && rows.firstMatch.isHittable) { app.swipeUp() }
        check(rows.firstMatch.exists && rows.firstMatch.isHittable, "N41: the Studio's chat in Work is a row")
        shot("N41-01 the list under the filter Work at 320 pt")
        // Back to All: the lines go, every chat is back.
        if tap(id: "home-filter-menu") { tap(label: "All") }
        check(waitFor { !line.exists }, "N41: under All no computer says the filter hides its chats")
        shot("N41-02 back to all chats")
    }
}
