import XCTest

/// #260 (owner, 2026-12-03): "Needs you at the computer: dialog open" gets a Dismiss, in the list row and in the chat's
/// card. Dismiss clears this one wait for every device: the row turns quiet, the count drops, the chat leaves "Only chats
/// that need you". A tap never opens the chat and nothing reaches the dialog. On the demo at 320 pt (the owner's phone);
/// the demo's "Pick the model" (c5c5) waits at the computer with an id.
extension FlowTourUITests {
    private static let waitPrefix = "c5c5"

    /// The Dismiss under the row of the waiting demo chat.
    private var rowDismiss: XCUIElement {
        app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "row-dismiss-\(Self.waitPrefix)")).firstMatch
    }

    private var waitRow: XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "session-row-\(Self.waitPrefix)")).firstMatch
    }

    /// The number in "N needs you", or nil when no chat needs the owner (the button is gone then).
    private func needsYouCount() -> Int? {
        let label = app.buttons.matching(NSPredicate(format: "label MATCHES '[0-9]+ needs? you'")).firstMatch
        guard label.exists else { return nil }
        return Int(label.label.split(separator: " ").first ?? "")
    }

    func testN28DismissAWaitAtTheComputerFromTheRow() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320"])
        for _ in 0..<6 where !(rowDismiss.exists && rowDismiss.isHittable) { app.swipeUp() }
        guard rowDismiss.waitForExistence(timeout: 8) else { check(false, "N28: the waiting row shows Dismiss under its line"); return }
        shot("N28-01 the waiting row with Dismiss at 320 pt")
        check(rowDismiss.frame.height >= 44 && rowDismiss.frame.width >= 44, "N28: Dismiss is at least 44 pt (\(box(rowDismiss)))")
        check(waitRow.exists && rowDismiss.frame.minY >= waitRow.frame.minY, "N28: Dismiss stands under the row's line, inside the row")
        check(rowDismiss.frame.maxX <= app.windows.firstMatch.frame.maxX, "N28: Dismiss is whole on a 320 pt screen")
        let before = needsYouCount()
        rowDismiss.tap()
        check(!element("screen-dialog-card").waitForExistence(timeout: 2), "N28: a tap on Dismiss does not open the chat")
        check(waitFor { !self.rowDismiss.exists }, "N28: once dismissed, the row offers no second Dismiss")
        // One less; at none the count is gone.
        let expected = (before ?? 1) > 1 ? (before ?? 1) - 1 : nil
        check(waitFor { self.needsYouCount() == expected },
              "N28: the count drops by one (\(String(describing: before)) before, \(String(describing: needsYouCount())) after)")
        check(waitRow.exists, "N28: the chat stays in the list, it is not muted or closed")
        shot("N28-02 the row dismissed, quiet")
        let filter = app.buttons.matching(NSPredicate(format: "label MATCHES '[0-9]+ needs? you'")).firstMatch
        if filter.exists, filter.isHittable {
            filter.tap()
            check(waitFor { !self.waitRow.exists }, "N28: the dismissed chat is not under 'Only chats that need you'")
            shot("N28-03 only the chats that need you, without the dismissed one")
        }
    }

    func testN29DismissAWaitAtTheComputerFromTheChat() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", Self.waitPrefix])
        let card = element("screen-dialog-card")
        guard card.waitForExistence(timeout: 8) else { check(false, "N29: the chat shows its wait at the computer"); return }
        let dismiss = element("attention-dismiss")
        for _ in 0..<4 where !(dismiss.exists && dismiss.isHittable) { app.swipeUp() }
        guard dismiss.exists, dismiss.isHittable else { check(false, "N29: the card offers Dismiss"); return }
        shot("N29-01 the card with Dismiss last")
        check(dismiss.frame.height >= 44, "N29: the card's Dismiss is a full button (\(box(dismiss)))")
        dismiss.tap()
        check(waitFor { !self.element("attention-dismiss").exists }, "N29: once dismissed, the card offers no Dismiss")
        check(staticText(beginning: "Waiting at the computer").waitForExistence(timeout: 4), "N29: the card says it quietly")
        shot("N29-02 the card dismissed, quiet")
    }
}
