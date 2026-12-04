import XCTest

/// Owner, 2026-12-02: "DRY code! DRY UI!" Every card that needs the owner is one frame with one button stack: the answers
/// first, then the ways on (Chat about this, Fix it), each a full button; Fix it is never small grey words. This walks
/// every card kind the demo holds, at 320 pt (the owner's phone) and at the default width, keeps a screenshot of each,
/// and checks what the owner sees: every button of the card whole in sight at once (inside the room the chat shows it
/// in, above the composer and the keyboard, not cut by an edge), one width, in its order, with the stack's spacing; and
/// the chat header between Back and Actions, never under them.
extension FlowTourUITests {
    /// Demo chat, its card, the buttons of its stack top to bottom (Deny and Allow share a row: only Allow is listed).
    private static let cardKinds: [(prefix: String, card: String, stack: [String])] = [
        ("5555", "permission-card", ["card-allow"]),
        ("7777", "question-card", ["question-send-answers", "question-chat-about-this"]),
        ("b0b0", "plan-card", ["plan-approve_bypass", "plan-approve_manual", "plan-revise"]),
        ("c1c1", "terminal-request-card", ["question-chat-about-this"]),
        ("c2c2", "terminal-request-card", []),
        ("c3c3", "attention-card", []),
        ("c4c4", "terminal-plan-card", ["plan-approve_auto", "plan-approve_manual", "plan-revise", "terminal-request-fix-it"]),
        // #255: a dialog no request describes, read from the screen: its words, its numbered choices, then Fix it.
        ("c5c5", "screen-dialog-card", ["screen-dialog-1", "screen-dialog-2", "fix-it", "attention-dismiss"]),
    ]

    /// The stack's spacing (`CardStack.spacing`) plus room for rounding: a wider gap means a button sits apart.
    private static let stackGap: CGFloat = 16
    /// The failed start's card and the bar it stands in (the room it has, above the composer).
    private static let failureCard = "new-chat-failure-card"
    private static let failureBar = "new-chat-failure"

    func testN10EveryCardKindIsOneFrameWithOneStack() {
        defer { failOnFailedChecks() }
        for (width, label) in [(["-FardeskWidth", "320"], "320 pt"), ([String](), "default width")] {
            for kind in Self.cardKinds {
                launchDemo(width + ["-FardeskOpenSession", kind.prefix])
                let card = element(kind.card)
                guard card.waitForExistence(timeout: 8) else { check(false, "N10 \(kind.prefix): \(kind.card) at \(label)"); continue }
                shot("N10-\(kind.prefix) \(kind.card) at \(label)")
                checkHeader(of: kind.prefix, at: label)
                checkTerminalWords(in: card, of: kind.prefix, at: label)
                // The feed scrolls the card's buttons into the room; then all of them must be whole there at once.
                if let last = kind.stack.last {
                    for _ in 0..<4 where !wholeInSight(element(last), card: kind.card) { app.swipeUp() }
                }
                shot("N10-\(kind.prefix) \(kind.card) at \(label), its buttons")
                checkStack(kind.stack, in: kind.card, of: kind.prefix, at: label)
                if kind.card == "screen-dialog-card" { checkChoiceIsTyped(card, at: label) }
            }
            checkFailedStartCard(width: width, label: label)
        }
    }

    /// The room a card's buttons must lie in: the feed's visible part (or, for a failed start, its bar above the
    /// composer), and above the keyboard when it is up.
    private func room(for card: String) -> CGRect {
        let area = card == Self.failureCard
            ? element(Self.failureBar).frame
            : app.scrollViews.containing(NSPredicate(format: "identifier == %@", card)).firstMatch.frame
        // The feed may reach under the bar; the room starts below it and ends above the keyboard.
        let bar = app.navigationBars.firstMatch
        let top = max(area.minY, bar.exists ? bar.frame.maxY : area.minY)
        let keyboard = app.keyboards.firstMatch
        let bottom = keyboard.exists ? min(area.maxY, keyboard.frame.minY) : area.maxY
        return CGRect(x: area.minX, y: top, width: area.width, height: max(0, bottom - top))
    }

    /// There, tappable, a full button (44 pt or more) and its whole frame inside the card's room: not cut by the room's
    /// edge, the composer or the keyboard. `isHittable` alone holds for a button cut in half.
    private func wholeInSight(_ button: XCUIElement, card: String) -> Bool {
        guard button.exists, button.isHittable, button.frame.height >= 44 else { return false }
        return room(for: card).insetBy(dx: -1, dy: -1).contains(button.frame)
    }

    /// Every button of the stack is whole in sight, as wide as the others, under the one before it with the stack's spacing.
    private func checkStack(_ ids: [String], in card: String, of prefix: String, at label: String) {
        let buttons = ids.map { element($0) }
        for (id, button) in zip(ids, buttons) {
            check(wholeInSight(button, card: card), "N10 \(prefix): \(id) whole in sight at \(label) (\(box(button)) in \(room(for: card)))")
        }
        for (above, below) in zip(buttons, buttons.dropFirst()) where above.exists && below.exists {
            let gap = below.frame.minY - above.frame.maxY
            check(gap >= 0 && gap <= Self.stackGap, "N10 \(prefix): \(below.identifier) right under \(above.identifier) at \(label) (gap \(gap))")
        }
        // Allow shares its row with Deny; every other button is the full width of the stack.
        let full = zip(ids, buttons).filter { $0.0 != "card-allow" && $0.1.exists }
        guard let width = full.first?.1.frame.width else { return }
        for (id, button) in full {
            check(abs(button.frame.width - width) <= 1, "N10 \(prefix): \(id) as wide as the stack at \(label)")
        }
    }

    /// A choice of the dialog is typed at the computer: the card says so, or the chat goes on and the card leaves.
    private func checkChoiceIsTyped(_ card: XCUIElement, at label: String) {
        guard tap(id: "screen-dialog-2") else { return check(false, "N10: the dialog's choice 2 at \(label)") }
        let typed = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Typed at the computer'")).firstMatch
        let deadline = Date().addingTimeInterval(6)
        while Date() < deadline, card.exists, !typed.exists { Thread.sleep(forTimeInterval: 0.2) }
        shot("N10-c5c5 after choice 2 at \(label)")
        check(typed.exists || !card.exists, "N10: choice 2 typed at the computer at \(label)")
    }

    /// The words of a dialog read from the screen are inside the card's width (they wrap, never run off to the side).
    private func checkTerminalWords(in card: XCUIElement, of prefix: String, at label: String) {
        let words = element("screen-dialog-text")
        guard words.exists else { return }
        check(words.frame.minX >= card.frame.minX - 1 && words.frame.maxX <= card.frame.maxX + 1,
              "N10 \(prefix): the dialog's words inside the card at \(label) (\(box(words)) in \(box(card)))")
        check(card.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Select model'")).count > 0, "N10 \(prefix): the dialog's own words at \(label)")
    }

    /// The chat header (title over the state line) lies between Back and Actions: at 320 pt "Needs you at the computer"
    /// ran under both buttons, cut at both ends (2026-12-02).
    private func checkHeader(of prefix: String, at label: String) {
        let header = element("session-title"), actions = element("session-actions")
        let back = app.navigationBars.buttons.matching(NSPredicate(format: "identifier != 'session-title' AND identifier != 'session-actions'")).firstMatch
        guard header.exists, actions.exists, back.exists else { return check(false, "N10 \(prefix): the header, Back and Actions at \(label)") }
        check(header.frame.minX >= back.frame.maxX - 1 && header.frame.maxX <= actions.frame.minX + 1,
              "N10 \(prefix): the header between Back and Actions at \(label) (\(box(back)) | \(box(header)) | \(box(actions)))")
    }

    /// A failed start (`-FardeskFailFirstStart YES`), the same frame in red. Every way on of the card is whole in sight
    /// at once above the composer; only while the keyboard is up may the card scroll inside its bar to show each of them.
    private func checkFailedStartCard(width: [String], label: String) {
        launchDemo(width + ["-FardeskManyAgents", "YES", "-FardeskFailFirstStart", "YES"])
        guard openSheetOnStudio(), tap(id: "start-session-button"), sendFirstMessage("Add a footer") else {
            return check(false, "N10: a failed start at \(label)")
        }
        guard element(Self.failureCard).waitForExistence(timeout: 8) else { return check(false, "N10: the failed start's card at \(label)") }
        Thread.sleep(forTimeInterval: 1)
        shot("N10-new-chat-failure at \(label)")
        let buttons = element(Self.failureCard).buttons.allElementsBoundByIndex
        let ids = buttons.map(\.identifier)
        check(ids.first == "new-chat-try-again" && ids.last == "new-chat-close" && ids.count >= 4, "N10: Try again first, Close last at \(label): \(ids)")
        let keyboardUp = app.keyboards.firstMatch.exists
        note("N10 failed start at \(label): keyboard \(keyboardUp ? "up" : "down"), room \(room(for: Self.failureCard))")
        for (id, button) in zip(ids, buttons) {
            if keyboardUp {
                for _ in 0..<4 where !wholeInSight(button, card: Self.failureCard) { element(Self.failureBar).swipeUp() }
            }
            check(wholeInSight(button, card: Self.failureCard), "N10: \(id) whole in sight at \(label) (\(box(button)) in \(room(for: Self.failureCard)))")
        }
        shot("N10-new-chat-failure at \(label), its ways on")
        check(Set(buttons.map { Int($0.frame.width.rounded()) }).count == 1, "N10: the ways on of a failed start are one width at \(label)")
    }
}
