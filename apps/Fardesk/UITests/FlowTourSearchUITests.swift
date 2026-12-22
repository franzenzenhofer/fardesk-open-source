import XCTest

/// The chat search of round 13 at 320 pt: Older chats of one computer (#208) and the main list (#210). Unlike the steps
/// of the tour, every check here fails its test.
extension FlowTourUITests {
    private var olderRows: XCUIElementQuery {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'older-chat-' AND identifier != 'older-chat-failed'"))
    }

    private var searchField: XCUIElement { app.searchFields.firstMatch }

    func waitFor(_ seconds: TimeInterval = 5, _ condition: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while Date() < deadline {
            if condition() { return true }
            Thread.sleep(forTimeInterval: 0.2)
        }
        return condition()
    }

    /// The field's own clear button, else delete key by key.
    private func clearSearchField() {
        let clear = searchField.buttons["Clear text"]
        if clear.exists, clear.isHittable { clear.tap(); return }
        searchField.tap()
        searchField.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 20))
    }

    private var olderField: XCUIElement { app.textFields["older-search-field"] }

    private func clearOlderField() {
        let clear = element("older-search-clear")
        check(clear.exists && clear.isHittable, "N13: the X that clears the words")
        if clear.exists { clear.tap() }
    }

    /// The owner saw two X (#208): one clears the words, no other X, Cancel or Close is in sight, and Search is a button.
    private func checkOneX() {
        let beside = ["Cancel", "Close", "close", "Clear text"].filter { app.buttons[$0].firstMatch.exists }
        check(beside.isEmpty, "N13: no second X beside the field, saw \(beside)")
        check(app.buttons.matching(identifier: "older-search-clear").count == 1, "N13: exactly one X")
        check(element("older-search-button").isHittable, "N13: a Search button beside the field")
        check(app.searchFields.count == 0, "N13: no system search field")
    }

    func testN13OlderChatsSearch() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320", "-FardeskOlderChats", "12"])
        let entry = element("older-chats-row")
        for _ in 0..<10 where !(entry.exists && entry.isHittable) { app.swipeUp() }
        guard entry.exists, entry.isHittable else { return check(false, "N13: the Older chats row of Studio") }
        entry.tap()
        check(waitFor { self.olderRows.count == 5 }, "N13: five older chats in the demo, saw \(olderRows.count)")
        check(olderField.waitForExistence(timeout: 5), "N13: the search field of Older chats")
        shot("N13-01 older chats, field empty, 320 pt")
        olderField.tap()
        olderField.typeText("widget")
        check(waitFor { self.olderRows.count == 1 }, "N13: exactly one older chat has 'widget', saw \(olderRows.count)")
        check(olderRows.firstMatch.label.localizedCaseInsensitiveContains("widget"), "N13: the hit is the widget chat")
        checkOneX()
        shot("N13-02 'widget' typed, one row, 320 pt")
        let searchKey = app.keyboards.buttons.matching(NSPredicate(format: "label ==[c] 'search'")).firstMatch
        check(searchKey.exists, "N13: the keyboard's return key says Search")
        if searchKey.exists { searchKey.tap() }
        check(waitFor { !self.app.keyboards.firstMatch.exists }, "N13: Search closes the keyboard")
        check(olderRows.count == 1, "N13: the result stays after Search")
        shot("N13-03 after Search: keyboard closed, result kept")
        clearOlderField()
        olderField.tap()
        olderField.typeText("zebra")
        check(waitFor { self.element("search-no-match").exists }, "N13: a word in no chat says so")
        check(olderRows.count == 0, "N13: no row for 'zebra'")
        element("older-search-button").tap()
        check(waitFor { !self.app.keyboards.firstMatch.exists }, "N13: the Search button closes the keyboard")
        check(element("search-no-match").exists, "N13: the words stay after the Search button")
        shot("N13-04 'zebra': no match, what was searched")
        clearOlderField()
        check(waitFor { self.olderRows.count == 5 }, "N13: cleared, all five rows again, saw \(olderRows.count)")
        shot("N13-05 cleared")
    }

    func testN14SearchOnTheMainList() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320"])
        note("N14 at launch: field there \(searchField.exists), in sight \(searchField.exists && searchField.isHittable)")
        shot("N14-01 list top at launch")
        app.swipeUp()
        shot("N14-02 scrolled into the list: the field hides")
        app.swipeDown()
        // The first swipe brings the list back to its top; the field comes out with the next pull at the top.
        if !(searchField.exists && searchField.isHittable) { app.swipeDown() }
        check(waitFor { self.searchField.exists && self.searchField.isHittable }, "N14: a pull shows the search field")
        shot("N14-03 pulled back: the field in sight")
        searchField.tap()
        searchField.typeText("tests")
        let sections = waitFor { self.element("search-section-live").exists && self.element("search-section-stopped").exists }
        check(sections, "N14: 'tests' is in a live and in a stopped chat: sections Live and Stopped")
        shot("N14-04 results for 'tests' at 320 pt")
        let stopped = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'search-hit-6666'")).firstMatch
        check(stopped.exists, "N14: the stopped chat with 'tests' is a hit")
        guard stopped.exists, stopped.isHittable else { return }
        stopped.tap()
        check(waitFor { self.element("session-actions").exists || self.element("composer-field").exists }, "N14: a tap opens the chat")
        shot("N14-05 the chat opened from the search")
        close()
        check(waitFor { self.element("search-results").exists }, "N14: back from the chat, the results are still there")
        clearSearchField()
        check(waitFor { !self.element("search-results").exists && self.rows.count > 0 }, "N14: cleared, the list is back")
        shot("N14-06 cleared: the list as it was")
    }

    /// #212: below a result list that found nothing, "Ask the Coordinator to find it" opens the Coordinator with the
    /// words in its composer; the owner sends it himself, so nothing is sent.
    func testN23AskTheCoordinatorToFindIt() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320"])
        app.swipeDown()
        check(waitFor { self.searchField.exists && self.searchField.isHittable }, "N23: a pull shows the search field")
        searchField.tap()
        searchField.typeText("zebra")
        check(waitFor { self.element("search-no-match").exists }, "N23: 'zebra' is in no chat")
        let net = element("search-net")
        check(net.waitForExistence(timeout: 5), "N23: the last row asks the Coordinator")
        shot("N23-01 no match, the net below it, 320 pt")
        guard net.exists, net.isHittable else { return check(false, "N23: the net row can be tapped") }
        net.tap()
        check(app.navigationBars["Coordinator"].waitForExistence(timeout: 5), "N23: the tap opens the Coordinator")
        let field = element("composer-field")
        check(field.waitForExistence(timeout: 5), "N23: the Coordinator's composer")
        let text = field.value as? String ?? ""
        check(text.contains("\"zebra\""), "N23: the composer holds the words, quoted; saw \(text)")
        check(!element("pending-message").exists, "N23: nothing is sent")
        shot("N23-02 the Coordinator, the text in its field, nothing sent")
    }
}
