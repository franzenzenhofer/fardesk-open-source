import XCTest

/// The list's most important action (owner, 2026-12-01: "tapping a chat in the list no longer opens it"): a tap on a
/// chat row opens that chat. And the row layout of the design kit: a row is at least 76 pt high and the rows lie
/// against each other, with no space of the list's own between them. On the demo, at 320 pt and at the default width.
extension FlowTourUITests {
    private var chatTitle: XCUIElement { element("session-title") }

    /// Taps `row` and says whether the chat's screen came; then goes back to the list.
    private func opens(_ row: XCUIElement, _ what: String) {
        guard row.waitForExistence(timeout: 8), row.isHittable else { check(false, "list tap: \(what) is on screen"); return }
        row.tap()
        check(chatTitle.waitForExistence(timeout: 6), "list tap: a tap on \(what) opens the chat")
        if chatTitle.exists { close() }
        _ = rows.firstMatch.waitForExistence(timeout: 6)
    }

    /// The rows in sight, top to bottom, that are whole on the screen.
    private func rowsInSight() -> [CGRect] {
        let window = app.windows.firstMatch.frame
        return rows.allElementsBoundByIndex.prefix(12).map(\.frame)
            .filter { $0.height > 0 && $0.minY >= window.minY && $0.maxY <= window.maxY }
            .sorted { $0.minY < $1.minY }
    }

    private func checkRowLayout(_ name: String) {
        let frames = rowsInSight()
        check(frames.count >= 2, "\(name): at least two chat rows in sight")
        for frame in frames {
            check(frame.height >= 75.5, "\(name): a chat row is at least 76 pt high (it is \(frame.height))")
            check(frame.height <= 100, "\(name): a chat row is not higher than two lines need (it is \(frame.height))")
        }
        // Rows of one computer lie against each other: the next row starts where this one ends. A row of the next
        // computer comes after that computer's header, so only a small step counts as "the next row of this card".
        for (upper, lower) in zip(frames, frames.dropFirst()) where lower.minY - upper.maxY < 20 {
            check(abs(lower.minY - upper.maxY) <= 1, "\(name): no space between two rows (\(lower.minY - upper.maxY) pt)")
        }
    }

    func testN26ATapOnARowOpensTheChat() {
        defer { failOnFailedChecks() }
        for width in ["320", nil] {
            launchDemo(width.map { ["-FardeskWidth", $0] } ?? [])
            let name = "list at \(width ?? "the default width")"
            shot("N26 \(name)")
            checkRowLayout(name)
            opens(rows.element(boundBy: 0), "the first row, \(name)")
            opens(rows.element(boundBy: 1), "the second row, \(name)")
            let chosen = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'session-row-2222'")).firstMatch
            for _ in 0..<8 where !(chosen.exists && chosen.isHittable) { app.swipeUp() }
            opens(chosen, "a row further down, \(name)")
        }
    }
}
