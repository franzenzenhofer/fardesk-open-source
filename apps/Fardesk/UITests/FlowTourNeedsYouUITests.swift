import XCTest

/// #257 (owner, 2026-12-02, with a picture): "N need you" showed a count, and the list under "Only chats that need you"
/// was empty. One rule now counts and lists: under the filter, every chat the count counts is a row, also when a home
/// filter hides it otherwise. On the demo at 320 pt (the owner's phone).
extension FlowTourUITests {
    /// A button of the filter row at the top of the list. SwiftUI may hand the row's identifier down to its buttons,
    /// so both places are asked.
    private func filterButton(_ label: NSPredicate) -> XCUIElement {
        let own = app.buttons.matching(identifier: "needs-you-filter").matching(label).firstMatch
        return own.exists ? own : element("needs-you-filter").buttons.matching(label).firstMatch
    }

    /// "1 needs you", "3 need you" (`NeedsYouLabel`).
    private var needsYouButton: XCUIElement { filterButton(NSPredicate(format: "label MATCHES '[0-9]+ needs? you'")) }

    private var onlyNeedsYou: XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label == 'Only chats that need you'")).firstMatch
    }

    func testN27TheNeedsYouListShowsTheChatsItCounts() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320"])
        _ = element("needs-you-filter").waitForExistence(timeout: 8)
        guard needsYouButton.waitForExistence(timeout: 8) else { check(false, "N27: the list says how many chats need you"); return }
        shot("N27-01 the list with the count")
        needsYouButton.tap()
        check(onlyNeedsYou.waitForExistence(timeout: 6), "N27: a tap on the count shows 'Only chats that need you'")
        check(waitFor { self.rows.count > 0 }, "N27: under the filter the chats that need you are rows, the list is not empty")
        shot("N27-02 only the chats that need you")
        // A home filter that hides most chats must not empty the filtered list while the count stays (the fault of #257).
        var homeFiltered = false
        if tap(id: "home-filter-menu"), tap(label: "Work") {
            homeFiltered = true
            check(waitFor { self.rows.count > 0 || !self.onlyNeedsYou.exists }, "N27: with a home filter too, the filter is either off or shows rows")
            shot("N27-03 the need-you list with the home filter Work")
        }
        let all = filterButton(NSPredicate(format: "label == 'All'"))
        if all.waitForExistence(timeout: 4), all.isHittable { all.tap() } else { check(false, "N27: the filter row has All") }
        check(waitFor { !self.onlyNeedsYou.exists && self.needsYouButton.exists }, "N27: All ends the filter, the count is back")
        // The home filter back to All (with the filter row's All gone, the menu's All is the only one).
        if homeFiltered, tap(id: "home-filter-menu") { tap(label: "All") }
        check(waitFor { self.rows.count > 0 }, "N27: with both filters off, the whole list is back")
        shot("N27-04 back to all chats")
    }
}
