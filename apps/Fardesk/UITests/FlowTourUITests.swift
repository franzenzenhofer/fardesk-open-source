import XCTest

/// Flow tour (owner, 2026-11-25): walks the app's user flows (numbered F01, F02 ...) in the demo and keeps one named
/// screenshot per step ("F37-1111-01 working session") for the UX duplication review. It asserts nothing about the UI:
/// a step it cannot reach is noted as "MISSING ..." and the walk goes on. `-FardeskDemoActions YES` lets the demo act
/// (Debug builds only), so whole flows can be walked. Run on a Mac with one iPhone simulator, never next to other heavy work.
@MainActor
final class FlowTourUITests: XCTestCase {
    var app = XCUIApplication()
    private let demo = ["-FardeskUITest", "YES", "-FardeskCleanStart", "YES", "-FardeskTailscale", "on", "-FardeskNoPushPrompt", "YES",
                        "-FardeskDemo", "YES", "-FardeskDemoActions", "YES"]
    /// The checks of the scroll tests that did not hold: unlike a step of the tour, each of them fails its test.
    private var failedChecks: [String] = []

    override func setUp() {
        continueAfterFailure = true
    }

    // MARK: Helpers

    private func launch(_ arguments: [String]) {
        app.terminate()
        app = XCUIApplication()
        app.launchArguments = arguments
        app.launch()
    }

    func launchDemo(_ extra: [String] = []) {
        launch(demo + extra)
        _ = rows.firstMatch.waitForExistence(timeout: 20)
    }

    var rows: XCUIElementQuery {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'session-row-'"))
    }

    func element(_ id: String) -> XCUIElement { app.descendants(matching: .any).matching(identifier: id).firstMatch }

    func shot(_ name: String) {
        Thread.sleep(forTimeInterval: 0.8)
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func missing(_ what: String) {
        let attachment = XCTAttachment(string: "MISSING \(what)")
        attachment.name = "MISSING \(what)"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @discardableResult
    func tap(id: String, wait: TimeInterval = 4) -> Bool {
        let target = element(id)
        guard target.waitForExistence(timeout: wait), target.isHittable else { missing("id \(id)"); return false }
        target.tap()
        return true
    }

    /// A button, then any element, with exactly this label.
    @discardableResult
    func tap(label: String, wait: TimeInterval = 4) -> Bool {
        let button = app.buttons[label].firstMatch
        if button.waitForExistence(timeout: wait), button.isHittable { button.tap(); return true }
        let any = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
        guard any.exists, any.isHittable else { missing("label \(label)"); return false }
        any.tap()
        return true
    }

    /// Closes a sheet, menu or pushed screen with whatever it offers.
    func close() {
        for label in ["Done", "Cancel", "Close"] where app.buttons[label].firstMatch.exists && app.buttons[label].firstMatch.isHittable {
            app.buttons[label].firstMatch.tap()
            return
        }
        let back = app.navigationBars.buttons.firstMatch
        if back.exists, back.isHittable { back.tap() } else { app.swipeDown() }
    }

    private func scrollShots(_ flow: String, pages: Int) {
        for page in 1...pages {
            app.swipeUp()
            shot("\(flow)-scroll-\(page)")
        }
    }

    // MARK: Before the demo

    func testF01FirstStartPairingAndTailscale() {
        launch(["-FardeskUITest", "YES", "-FardeskCleanStart", "YES", "-FardeskTailscale", "on", "-FardeskNoPushPrompt", "YES"])
        _ = element("onboarding").waitForExistence(timeout: 15)
        shot("F01-01 first start")
        if tap(id: "onboarding-pairing-problems") { shot("F07-02 pairing problems"); close() }
        launch(["-FardeskUITest", "YES", "-FardeskCleanStart", "YES", "-FardeskTailscale", "off", "-FardeskNoPushPrompt", "YES"])
        _ = element("tailscale-off").waitForExistence(timeout: 15)
        shot("F02-01 tailscale off")
    }

    // MARK: The list

    func testF14List() {
        launchDemo()
        shot("F14-01 list top")
        scrollShots("F14-02 list", pages: 4)
        launchDemo()
        if tap(id: "toc-chip-Laptop") { shot("F17-01 jumped to Laptop") }
        if tap(id: "machine-header-Studio") { shot("F16-01 Studio collapsed"); tap(id: "machine-header-Studio") }
        if tap(id: "home-filter-menu") {
            shot("F18-01 filter menu")
            if tap(label: "Work") { shot("F18-02 filtered to Work") }
            if tap(id: "home-filter-menu") { tap(label: "All") }
        }
        if tap(label: "Notifications") { shot("F29-01 pause menu"); app.tap() }
        let needs = app.buttons.matching(NSPredicate(format: "label MATCHES '[0-9]+ needs? you'")).firstMatch
        if needs.exists, needs.isHittable { needs.tap(); shot("F19-01 first that needs me"); close() } else { missing("need you button") }
    }

    /// The owner's phone is 320 pt wide (Display Zoom): the header must show its three icons and no "..." there, New
    /// floats at the bottom right, and a long-pressed bubble stays in sight under its menu.
    func testN01NarrowScreenHeaderAndBubbles() {
        let narrow = ["-FardeskWidth", "320"]
        launchDemo(narrow)
        shot("N01-01 list header at 320 pt")
        for id in ["home-filter-menu", "coordinator-row", "settings-button", "new-session-button"] where !element(id).isHittable {
            missing("at 320 pt: \(id)")
        }
        if !app.buttons["Notifications"].firstMatch.isHittable { missing("at 320 pt: Notifications") }
        if tap(label: "Notifications") { tap(label: "Pause for 1 hour"); shot("N01-02 header while paused") }
        if tap(id: "settings-button") { shot("N01-03 settings opened from the header"); close() }
        if tap(id: "home-filter-menu") { shot("N01-04 filter menu at 320 pt") }
        // One launch per bubble: an open menu of the first press must not swallow the second press.
        for name in ["own", "answer"] {
            launchDemo(narrow + ["-FardeskOpenSession", "2222"])
            let bubble = element("message-menu-\(name)")
            guard bubble.waitForExistence(timeout: 8) else { missing("message-menu-\(name)"); continue }
            bubble.press(forDuration: 1.2)
            shot("N02-01 long press on the \(name) bubble")
            if !app.buttons["Copy"].firstMatch.exists { missing("Copy in the long-press menu of the \(name) bubble") }
        }
    }

    /// Every card that asks the owner something, at 320 pt: nothing cut off, even padding, the buttons in reach.
    func testN03NarrowScreenCards() {
        let cards = [("5555", "permission"), ("7777", "question parts"), ("b0b0", "plan"), ("c1c1", "question at terminal"), ("c4c4", "plan at terminal"),
                     ("1111", "working"), ("3333", "ended")]
        for (prefix, kind) in cards {
            launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", prefix])
            shot("N03-\(prefix)-01 \(kind) at 320 pt")
            app.swipeUp()
            shot("N03-\(prefix)-02 \(kind) at 320 pt, end")
        }
        launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", "1111"])
        if tap(id: "session-actions") { shot("N03-actions-01 actions menu at 320 pt") }
        if tap(label: "More") { shot("N03-actions-02 more at 320 pt") }
    }

    /// A message written into a working chat at 320 pt: the chat rests on its end, no line contradicts the checks.
    func testN04MessageIntoAWorkingChat() {
        launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", "1111"])
        let field = element("composer-field")
        guard field.waitForExistence(timeout: 8) else { missing("composer-field"); return }
        field.tap()
        field.typeText("talk to me")
        guard tap(id: "send-button", wait: 2) || tap(label: "Send", wait: 2) else { return }
        shot("N04-01 after the send: the chat rests on its end, the header is calm")
        // A working chat shows its dots at once (no words before a long quiet).
        if !element("working-line").exists { missing("working dots in a working chat") }
    }

    func testF20RowGesturesAndMachines() {
        launchDemo()
        let row = rows.element(boundBy: 0)
        if row.waitForExistence(timeout: 10) {
            row.swipeRight(); shot("F20-01 swipe right"); app.tap()
            row.swipeLeft(); shot("F21-01 swipe left"); app.tap()
            row.press(forDuration: 1.2); shot("F22-01 row long press"); app.tap()
        }
        // Since round 9 an offline machine's reason stands under its header: the list shows it, no sheet to open.
        for page in 1...3 {
            app.swipeUp()
            shot("F24-0\(page) offline reasons in the list")
        }
    }

    func testF33CoordinatorAndOlderChats() {
        launchDemo()
        if tap(id: "coordinator-row") {
            shot("F34-01 coordinator")
            app.navigationBars["Coordinator"].staticTexts.firstMatch.tap()
            shot("F34-02 what the Coordinator remembers")
            close(); close()
        }
        for _ in 0..<8 { app.swipeUp() }
        shot("F33-01 end of the list")
        if tap(label: "Older chats") { shot("F35-01 older chats"); close() }
    }

    // MARK: Sessions

    func testF37EverySessionKind() {
        let kinds = [("1111", "working"), ("2222", "your turn"), ("3333", "ended"), ("5555", "permission"), ("7777", "question parts"),
                     ("b0b0", "plan"), ("c1c1", "question at terminal"), ("c2c2", "permission at terminal"), ("c3c3", "waiting at terminal"), ("c4c4", "plan at terminal")]
        for (prefix, kind) in kinds {
            launchDemo(["-FardeskOpenSession", prefix])
            shot("F37-\(prefix)-01 \(kind)")
            app.swipeDown()
            shot("F37-\(prefix)-02 \(kind) earlier")
        }
    }

    func testF41SessionInfoAndActions() {
        launchDemo(["-FardeskOpenSession", "1111"])
        if tap(id: "tasklist-bar") { shot("F63-01 tasklist"); close() }
        if tap(id: "session-title") { shot("F41-01 session info"); scrollShots("F41-02 session info", pages: 2); close() }
        // Since round 9 name, colour, pin and picture live in the info sheet (Actions > Edit chat).
        if tap(id: "session-actions") { shot("F65-01 actions menu"); app.tap() }
        if tap(id: "session-actions"), tap(label: "Edit chat") { shot("F71-01 edit chat sheet"); close() }
        if tap(id: "session-actions"), tap(label: "More") { shot("F65-02 more submenu"); app.tap() }
        if tap(id: "session-actions"), tap(label: "End chat") { shot("F69-01 end confirmation"); close() }
    }

    func testF46SendAndAttach() {
        launchDemo(["-FardeskOpenSession", "2222"])
        if tap(id: "add-attachment-button") { shot("F48-01 attachment menu"); app.tap() }
        let field = element("composer-field")
        if field.waitForExistence(timeout: 5) {
            field.tap()
            field.typeText("Please add a test for the totals")
            shot("F46-01 typed")
            if tap(id: "send-button", wait: 2) || tap(label: "Send", wait: 2) { shot("F46-02 sent"); Thread.sleep(forTimeInterval: 2); shot("F46-03 answered") }
        } else { missing("composer-field") }
    }

    func testF52CardsAnswered() {
        launchDemo(["-FardeskOpenSession", "5555"])
        if tap(label: "Allow") { shot("F52-02 permission allowed") }
        launchDemo(["-FardeskOpenSession", "b0b0"])
        if tap(label: "Show the whole plan") { shot("F54-02 whole plan") }
        launchDemo(["-FardeskOpenSession", "7777"])
        if tap(label: "Chat about this") { shot("F57-01 chat about this field") }
        launchDemo(["-FardeskOpenSession", "3333"])
        if tap(id: "session-actions"), tap(id: "action-start-fresh") {
            shot("F62-01 start fresh asks first")
            if tap(id: "confirm-start-fresh") { shot("F62-02 start fresh opens the new chat"); close() }
        }
    }

    // MARK: New chat (start-empty)

    func testF86NewChatOpensAtOnce() {
        launchDemo()
        guard tap(id: "new-session-button") else { return }
        shot("F86-01 new session sheet")
        scrollShots("F86-02 new session sheet", pages: 2)
        if tap(id: "start-session-button") {
            shot("F94-01 new chat opened")
            let field = element("composer-field")
            if field.waitForExistence(timeout: 5) {
                field.tap()
                field.typeText("Add a dark mode toggle")
                shot("F94-02 first message typed")
                if tap(id: "send-button", wait: 2) || tap(label: "Send", wait: 2) { shot("F94-03 first message sent") }
            }
            close()
            shot("F94-04 list with the new chat")
        }
    }

    // MARK: Settings

    func testF95EverySettingsPart() {
        launchDemo(["-FardeskScreen", "settings"])
        shot("F95-01 settings top")
        scrollShots("F95-02 settings", pages: 5)
        let parts = ["settings-machines", "settings-this-device", "settings-notifications", "settings-appearance", "settings-hidden-chats",
                     "settings-voice", "settings-security", "settings-pairing-problems", "settings-about", "settings-order-in-list",
                     "settings-default-pictures", "lock-mode-row"]
        for part in parts {
            launchDemo(["-FardeskScreen", "settings"])
            var found = element(part).waitForExistence(timeout: 3)
            for _ in 0..<5 where !(found && element(part).isHittable) {
                app.swipeUp()
                found = element(part).exists
            }
            guard found, element(part).isHittable else { missing("settings part \(part)"); continue }
            element(part).tap()
            shot("F95-\(part)")
            if part == "settings-machines", tap(label: "Studio", wait: 3) {
                shot("F99-01 one machine")
                if tap(id: "settings-pair-other-device", wait: 3) { shot("F100-01 pair another device"); close() }
            }
        }
    }
}

// MARK: Chat scrolling (round 11; the design is described at `FeedView`)

/// The long demo chat at 320 pt: every check that fails is a `missing(...)` with its own screenshot, the walk goes on,
/// and at its end the test FAILS with the list of failed checks (a run that only notes them reads as green).
extension FlowTourUITests {
    static let ownLast = "Fixed."
    static let lateRow = "A late row from the demo."
    private static let longAnswerEnd = "Long answer end marker."
    /// The lower edge of the chat's bar at 320 pt: a row above it is not in sight.
    static let underTheBar: CGFloat = 130
    /// A row that is being read keeps its place to within this.
    private static let stays: CGFloat = 2

    func staticText(beginning prefix: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
    }

    /// A frame for the notes; an element that is not there says so instead of failing the test.
    func box(_ target: XCUIElement) -> String { target.exists ? "\(target.frame)" : "absent" }

    func minY(_ target: XCUIElement) -> CGFloat { target.exists ? target.frame.minY : -10_000 }

    private func maxY(_ target: XCUIElement) -> CGFloat { target.exists ? target.frame.maxY : -10_000 }

    /// Where the feed ends: the top of the composer (the window's bottom edge when there is none).
    var feedBottom: CGFloat {
        let composer = element("composer-field")
        return composer.exists ? composer.frame.minY : app.windows.firstMatch.frame.maxY
    }

    /// "Fully in sight above the composer": there, hittable, and its whole frame between the window top and the composer.
    func inSight(_ target: XCUIElement) -> Bool {
        guard target.exists, target.isHittable else { return false }
        let frame = target.frame
        return frame.minY >= app.windows.firstMatch.frame.minY && frame.maxY <= feedBottom + 1
    }

    func waitInSight(_ target: XCUIElement, seconds: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while Date() < deadline {
            if inSight(target) { return true }
            Thread.sleep(forTimeInterval: 0.2)
        }
        return inSight(target)
    }

    /// A failed check: the unreachable step is counted and the screen at that moment is kept.
    private func fail(_ what: String) {
        failedChecks.append(what)
        missing(what)
        shot("N05 MISSING \(what)")
    }

    func failOnFailedChecks() {
        XCTAssert(failedChecks.isEmpty, "\(failedChecks.count) scroll checks failed:\n" + failedChecks.joined(separator: "\n"))
    }

    /// The end of a row taller than the feed is in sight: its lower edge lies between the bar and the composer.
    private func endInSight(_ target: XCUIElement) -> Bool {
        target.exists && maxY(target) > Self.underTheBar && maxY(target) <= feedBottom + 1
    }

    private func waitEndInSight(_ target: XCUIElement, seconds: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while Date() < deadline, !endInSight(target) { Thread.sleep(forTimeInterval: 0.2) }
        return endInSight(target)
    }

    func note(_ text: String) {
        print("N05 \(text)")
        let attachment = XCTAttachment(string: text)
        attachment.name = "N05 measured: \(text)"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func check(_ ok: Bool, _ what: String) {
        if !ok { fail(what) }
    }

    func send(_ text: String) -> Bool {
        let field = element("composer-field")
        guard field.waitForExistence(timeout: 5) else { fail("composer-field"); return false }
        field.tap()
        field.typeText(text)
        return tap(id: "send-button", wait: 2) || tap(label: "Send", wait: 2)
    }

    func closeKeyboard() {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.25)).tap()
        Thread.sleep(forTimeInterval: 0.6)
    }

    func openLongChat(_ extra: [String] = []) -> Bool {
        launchDemo(["-FardeskWidth", "320", "-FardeskLongChat", "400"] + extra)
        return tapLongChatRow()
    }

    private func tapLongChatRow() -> Bool {
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'session-row-2222'")).firstMatch
        _ = row.waitForExistence(timeout: 5)
        for _ in 0..<8 where !(row.exists && row.isHittable) { app.swipeUp() }
        guard row.exists, row.isHittable else { fail("list row of the 2222 chat"); return false }
        row.tap()
        return true
    }

    var messageTexts: [XCUIElement] {
        app.staticTexts.matching(NSPredicate(format: "identifier BEGINSWITH 'message-menu'")).allElementsBoundByIndex
    }

    /// A message to watch whether it moves, chosen by its frame alone: the one whose top edge is nearest the middle
    /// of the feed, so neither the bar nor the composer cuts the edge that is measured.
    private func rowBeingRead() -> XCUIElement? {
        let bottom = feedBottom
        let middle = (Self.underTheBar + bottom) / 2
        let frames = messageTexts.map { ($0, $0.frame) }
        note("rows to watch: \(frames.count) messages, top edges \(frames.map { Int($0.1.minY) })")
        // A tall row may start above the bar: its top edge is measured all the same.
        return frames.filter { $0.1.maxY > Self.underTheBar && $0.1.minY < bottom - 20 }
            .min { abs($0.1.minY - middle) < abs($1.1.minY - middle) }?.0
    }

    /// The row with this label again. A long answer's whole label is too long for a query, its beginning is enough.
    func sameRow(_ label: String) -> XCUIElement {
        staticText(beginning: String(label.prefix(60).prefix { !$0.isNewline }))
    }

    private func olderRowText() -> XCUIElement? { messageTexts.first { inSight($0) } }

    func testN05LongChat() {
        defer { failOnFailedChecks() }
        // Older rows arrive six seconds late, so step h can read the place while they are on their way.
        guard openLongChat(Self.slowOlderRows) else { return }
        stepOpenedFromList()
        stepOpenedAgain()
        stepKeyboardAndSend()
        stepReadingOlderRows()
        stepLoadEarlierAndLongMessage()
    }

    /// j. A new, empty chat fits the screen; a long answer makes it scroll. Its end is in sight, keyboard open or not.
    func testN06NewChatLongAnswer() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320"])
        guard tap(id: "new-session-button"), tap(id: "start-session-button"), send("long answer please") else {
            fail("j: a new chat with a first message")
            return
        }
        let end = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", Self.longAnswerEnd)).firstMatch
        let arrived = end.waitForExistence(timeout: 8)
        check(arrived && waitEndInSight(end, seconds: 2), "j: the end of a long answer in a new chat is in sight, keyboard open")
        note("j: answer end frame \(box(end)), composer top \(feedBottom), keyboard = \(app.keyboards.firstMatch.exists)")
        shot("N06-01 long answer in a new chat")
        closeKeyboard()
        check(endInSight(end), "j: the end of the long answer is in sight after the keyboard closed")
        note("j: keyboard closed, answer end frame \(box(end)), composer top \(feedBottom)")
        shot("N06-02 keyboard closed")
    }

    /// k. The same chat again, now in memory: back to the list, tap its row, the newest row is in sight at once.
    private func stepOpenedAgain() {
        let back = app.navigationBars.buttons.firstMatch
        guard back.exists, back.isHittable else { fail("k: the back button of the chat"); return }
        back.tap()
        guard tapLongChatRow() else { return }
        let last = staticText(beginning: Self.ownLast)
        check(waitInSight(last, seconds: 2), "k: opened again from the list, the newest row is in sight within 2 s")
        note("k: last row frame \(box(last)), composer top \(feedBottom)")
        shot("N05-01b opened again")
    }

    /// a. The chat's own last row is "Fixed. ..." (the generated rows sit in front of the demo's), so that is the end.
    private func stepOpenedFromList() {
        let last = staticText(beginning: Self.ownLast)
        let seen = waitInSight(last, seconds: 2)
        let first = olderRowText().map { String($0.label.prefix(30)) } ?? "none"
        note("a: last row in sight within 2 s = \(seen), frame \(box(last)), composer top \(feedBottom), first row in sight: \(first), Load earlier visible = \(element("load-earlier").isHittable)")
        check(seen, "a: opened from the list, the newest row is in sight within 2 s (blank chat check)")
        shot("N05-01 opened from the list")
    }

    /// b, c, d, e. The keyboard, a send and the answer, each with the newest row in sight above the composer.
    private func stepKeyboardAndSend() {
        element("composer-field").tap()
        _ = app.keyboards.firstMatch.waitForExistence(timeout: 5)
        let last = staticText(beginning: Self.ownLast)
        check(waitInSight(last, seconds: 2), "b: keyboard open, the last row is in sight above the composer")
        note("b: last row frame \(box(last)), composer top \(feedBottom)")
        shot("N05-02 keyboard open")
        guard send("scroll test one") else { return }
        let bubble = staticText(beginning: "scroll test one")
        check(waitInSight(bubble, seconds: 2) && app.keyboards.firstMatch.exists, "c: the sent bubble is in sight, keyboard open")
        note("c: bubble frame \(box(bubble)), composer top \(feedBottom)")
        shot("N05-03 sent")
        let answer = staticText(beginning: "This is a demo chat")
        let arrived = answer.waitForExistence(timeout: 8)
        check(arrived && waitInSight(answer, seconds: 2) && app.keyboards.firstMatch.exists, "d: the answer is in sight above the composer, keyboard open")
        note("d: answer frame \(box(answer)) below bubble end \(maxY(bubble)), composer top \(feedBottom)")
        shot("N05-04 answer with keyboard open")
        closeKeyboard()
        check(inSight(answer), "e: keyboard closed, the newest row is in sight at the bottom")
        note("e: answer frame \(box(answer)), keyboard shown = \(app.keyboards.firstMatch.exists), composer top \(feedBottom)")
        shot("N05-05 keyboard closed")
    }

    /// f, g. A row arrives while the owner reads further up: nothing moves, the pill shows, the pill brings the end back.
    private func stepReadingOlderRows() {
        // The demo answers this exact text late, on its own, so the row arrives while the feed is scrolled up.
        guard send("late row please") else { return }
        closeKeyboard()
        for _ in 0..<3 { app.swipeDown() }
        Thread.sleep(forTimeInterval: 1)
        guard let watched = rowBeingRead() else { fail("f: a visible older row to watch"); return }
        let label = watched.label
        let before = minY(watched)
        let pill = element("new-activity")
        let shown = pill.waitForExistence(timeout: 16)
        // A new row at the end leaves the order of the rows above it alone, so the same element is measured again.
        let moved = abs(minY(watched) - before)
        let name = label.trimmingCharacters(in: .whitespacesAndNewlines).prefix(20)
        note("f: watched row '\(name)' minY \(before) -> \(minY(watched)), moved \(moved), pill = \(shown)")
        check(moved <= Self.stays, "f: the row being read moved by \(moved) pt when a new row arrived")
        check(shown, "f: the New activity button is missing")
        shot("N05-06 scrolled up, new row")
        guard shown, pill.isHittable else { return }
        pill.tap()
        check(waitInSight(staticText(beginning: Self.lateRow), seconds: 2), "g: after the pill the newest row is in sight")
        shot("N05-07 pill brings the end back")
    }

    /// h, i. At the top older rows load by themselves (ticket 180; a tap is no longer needed, and the button is out of
    /// sight once they landed) and the row that was at the top stays where it was (strict, `olderRowsLoadByThemselves`);
    /// a long message sent from further up still shows its last line.
    private func stepLoadEarlierAndLongMessage() {
        olderRowsLoadByThemselves(
            "h", onItsWay: "N05-08a at the top, older rows on their way", landed: "N05-08 older rows loaded by themselves, the place kept")
        sendLongMessageFromFarUp()
    }

    private func sendLongMessageFromFarUp() {
        let late = staticText(beginning: Self.lateRow)
        for _ in 0..<60 where !inSight(late) { app.swipeUp(velocity: .fast) }
        note("i: newest row in sight before the send = \(inSight(late))")
        let text = String(repeating: "Long message about scrolling to the end. ", count: 15)
        guard send(text) else { return }
        let bubble = staticText(beginning: "Long message about")
        // The bubble is taller than the feed at 320 pt, so only its END must be in sight: between the bar and the composer.
        _ = bubble.waitForExistence(timeout: 2)
        let seen = waitEndInSight(bubble, seconds: 2)
        note("i: long bubble frame \(box(bubble)), maxY \(maxY(bubble)), composer top \(feedBottom), keyboard = \(app.keyboards.firstMatch.exists)")
        check(seen, "i: the end of the long sent bubble is in sight above the composer")
        shot("N05-09 long message sent")
    }
}

// MARK: Baseline numbers (round 12, measure first)

/// The numbers of the chat as the app itself measures them (`FeedMeasures`, `TapClock`), read from the DEBUG probes
/// `tapclock-<key>`: tap to screen, tap to rows drawn, memory, scroll hitches, send to bubble, event to row. For a long
/// demo chat of 400 and of 2,000 rows, each once as shipped (first page of 50 rows) and once with the whole chat in the
/// feed (`-FardeskFirstPage`). Nothing is asserted: a number the app did not report stays empty and is noted.
extension FlowTourUITests {
    private static let baselineSwipes = 12

    /// The app's own value behind `tapclock-<key>`, or nil (noted) when it reported none.
    private func appNumber(_ key: String, wait: TimeInterval = 5) -> Int? {
        let probe = element("tapclock-\(key)")
        if probe.waitForExistence(timeout: wait), let value = Int(probe.label.filter(\.isNumber)) { return value }
        missing("baseline probe \(key)")
        return nil
    }

    func testN07BaselineNumbers() {
        var runs: [[String: Any]] = []
        for rows in [400, 2000] {
            for wholeChat in [false, true] { runs.append(baselineRun(rows: rows, wholeChat: wholeChat)) }
        }
        let data = (try? JSONSerialization.data(withJSONObject: ["runs": runs], options: [.sortedKeys])) ?? Data()
        let line = String(decoding: data, as: UTF8.self)
        print("BASELINE \(line)")
        let attachment = XCTAttachment(string: line)
        attachment.name = "N07 baseline numbers (JSON)"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func baselineRun(rows: Int, wholeChat: Bool) -> [String: Any] {
        var arguments = ["-FardeskWidth", "320", "-FardeskLongChat", "\(rows)"]
        if wholeChat { arguments += ["-FardeskFirstPage", "\(rows + 10)"] }
        launchDemo(arguments)
        var numbers: [String: Any] = ["rows": rows, "firstPage": wholeChat ? "whole chat" : "50 rows"]
        func put(_ key: String, _ value: Int?) { numbers[key] = value ?? NSNull() }
        guard tapLongChatRow() else { return numbers }
        put("tapToScreenMs", appNumber("session.open"))
        put("tapToRowsDrawnMs", appNumber("session.rows", wait: 30))
        put("memoryMB", appNumber("memory.mb"))
        shot("N07-\(rows)-\(wholeChat ? "whole" : "page")-01 opened")
        // Up towards the older rows with fast swipes, then back down; the meter reports when each scroll rests.
        for _ in 0..<Self.baselineSwipes { app.swipeDown(velocity: .fast) }
        for _ in 0..<Self.baselineSwipes { app.swipeUp(velocity: .fast) }
        Thread.sleep(forTimeInterval: 2)
        let scrollMs = appNumber("hitch.total.scroll.ms")
        let hitchMs = appNumber("hitch.total.ms")
        put("scrollMs", scrollMs)
        put("hitchMs", hitchMs)
        put("worstFrameMs", appNumber("hitch.total.worst.ms"))
        put("scrolls", appNumber("hitch.total.scrolls"))
        if let scrollMs, let hitchMs, scrollMs > 0 { numbers["hitchMsPerS"] = (Double(hitchMs) * 10_000 / Double(scrollMs)).rounded() / 10 }
        guard send("baseline send") else { return numbers }
        put("sendToBubbleMs", appNumber("send.bubble"))
        put("sendToPendingMs", appNumber("send.pending"))
        // The demo's answer comes as a streamed row while the chat is on screen.
        _ = staticText(beginning: "This is a demo chat").waitForExistence(timeout: 8)
        Thread.sleep(forTimeInterval: 1)
        put("eventToRowMs", appNumber("event.row"))
        shot("N07-\(rows)-\(wholeChat ? "whole" : "page")-02 sent and answered")
        return numbers
    }
}

// MARK: The composer (tickets 222 and 225)

/// The reply field with the keyboard open: after a send it is empty, and with pictures attached the whole composer
/// stays above the keyboard. Each failed check fails the test, like the scroll checks.
extension FlowTourUITests {
    private func fieldIsEmpty(_ field: XCUIElement) -> Bool {
        let value = field.value as? String ?? ""
        return value.isEmpty || value == field.placeholderValue
    }

    /// 225: text ending in a misspelt word, so the keyboard holds an open suggestion when Send is tapped. Whatever the
    /// keyboard commits after the clear, the field is empty right after the send and still 2 s later.
    func testN09FieldEmptyAfterSend() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", "2222"])
        let field = element("composer-field")
        guard field.waitForExistence(timeout: 8) else { fail("composer-field"); return }
        field.tap()
        field.typeText("please check the totls in the albm")
        guard tap(id: "send-button", wait: 2) else { fail("225: the send button"); return }
        check(fieldIsEmpty(field), "225: the field is empty right after Send, it holds '\(field.value as? String ?? "")'")
        Thread.sleep(forTimeInterval: 2)
        check(fieldIsEmpty(field), "225: the field is empty 2 s after Send, it holds '\(field.value as? String ?? "")'")
        shot("N09-01 field after the send")
    }

    /// 222: with two pictures attached and the keyboard open, the whole composer is above the keyboard: the pictures'
    /// remove buttons, the add button, the field, the mic and Send. In both orders (keyboard first, then the pictures;
    /// pictures first, then the keyboard), with the feed's rows and with the feed held on its loading skeleton, at 320 pt
    /// and at the simulator's own width. In the working chat: its task list bar leaves the least room.
    func testN08ComposerAboveKeyboard() {
        defer { failOnFailedChecks() }
        for width in [["-FardeskWidth", "320"], []] {
            for skeleton in [true, false] {
                for picturesFirst in [false, true] {
                    composerAboveKeyboard(width: width, skeleton: skeleton, picturesFirst: picturesFirst)
                }
            }
        }
    }

    private func composerAboveKeyboard(width: [String], skeleton: Bool, picturesFirst: Bool) {
        let name = "\(width.isEmpty ? "own width" : "320 pt"), \(skeleton ? "skeleton" : "rows"), "
            + (picturesFirst ? "pictures first" : "keyboard first")
        let pictures = [picturesFirst ? "-FardeskComposerPictures" : "-FardeskComposerPicturesOnFocus", "2"]
        launchDemo(width + pictures + (skeleton ? ["-FardeskHoldSkeleton", "YES"] : []) + ["-FardeskOpenSession", "1111"])
        let field = element("composer-field")
        guard field.waitForExistence(timeout: 8) else { fail("222 \(name): the reply field"); return }
        field.tap()
        let keyboard = app.keyboards.firstMatch
        guard keyboard.waitForExistence(timeout: 5) else { fail("222 \(name): the keyboard did not open"); return }
        let removes = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "remove-picture-"))
        let deadline = Date().addingTimeInterval(6)
        while removes.count < 2, Date() < deadline { Thread.sleep(forTimeInterval: 0.2) }
        check(removes.count == 2, "222 \(name): two pictures in the composer, found \(removes.count)")
        // The keyboard and the grown composer settle.
        Thread.sleep(forTimeInterval: 1)
        let parts = [("Send", element("send-button")), ("field", field), ("add", element("add-attachment-button")),
                     ("mic", element("dictation-button"))] + removes.allElementsBoundByIndex.map { ("picture", $0) }
        let top = keyboard.frame.minY
        for (part, target) in parts {
            let above = target.exists && target.frame.maxY <= top + 0.5 && target.frame.minY >= app.windows.firstMatch.frame.minY
            check(above && target.isHittable, "222 \(name): \(part) fully above the keyboard (\(box(target)), keyboard top \(top))")
        }
        let send = element("send-button")
        note("222 \(name): Send \(box(send)), field \(box(field)), keyboard \(keyboard.frame)")
        shot("N08 \(name)")
    }

    /// 185: a message the computer refuses shows the red "!" beside its bubble and red "Not sent" where the time was, its
    /// menu holds Try Again, Discard and Info, and a tap on the bubble sends it again (the demo refuses only the
    /// first send). A picture shows its upload as a ring with Cancel; Cancel keeps the message as not sent, a tap sends it
    /// again. At 320 pt.
    func testN11FailedAndWaitingMessages() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", "2222", "-FardeskRefuseFirstSend", "YES"])
        sendInComposer("please send me twice")
        let badge = element("failure-badge")
        check(badge.waitForExistence(timeout: 6), "185: the red badge beside a refused message")
        check(app.staticTexts["Not sent"].exists, "185: Not sent where the time was")
        shot("N11-01 failed: badge and Not sent at 320 pt")
        // The bubble sits in the message menu, whose identifier is the one tests see.
        let bubble = element("pending-message").descendants(matching: .any).matching(identifier: "message-menu-own").firstMatch
        if bubble.exists {
            bubble.press(forDuration: 1.0)
            check(app.buttons["Discard"].waitForExistence(timeout: 3), "185: Discard in the menu of a failed message")
            check(app.buttons["Try Again"].exists, "185: Try Again in the menu of a failed message")
            shot("N11-02 the menu of a failed message")
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)).tap()
            Thread.sleep(forTimeInterval: 0.8)
            bubble.tap()
        }
        check(waitUntilGone(badge, timeout: 6), "185: a tap on the failed bubble sends it again")
        shot("N11-03 after a tap: sent")

        launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", "2222", "-FardeskSlowUploads", "YES", "-FardeskComposerPictures", "1"])
        sendInComposer("a picture on a slow link")
        let cancel = element("upload-cancel")
        check(cancel.waitForExistence(timeout: 6), "165: the upload ring with Cancel on the picture")
        shot("N11-04 upload ring at 320 pt")
        Thread.sleep(forTimeInterval: 1.5)
        shot("N11-05 the ring fills")
        if cancel.exists { cancel.tap() }
        check(badge.waitForExistence(timeout: 4), "165: a cancelled upload stays as not sent")
        shot("N11-06 cancelled: kept to send again")
        if bubble.waitForExistence(timeout: 2) { bubble.tap() }
        check(cancel.waitForExistence(timeout: 4), "165: a tap sends the cancelled picture again")
        check(waitUntilGone(cancel, timeout: 12), "165: the ring goes once the picture is stored")
        shot("N11-07 sent again")
    }

    /// 197: a picture whose machine measured it (the demo's hero picture in the "Hero section redesign" chat) takes its
    /// final size and shows its blur at once, then the picture fades in over it without a jump; a picture that cannot be
    /// loaded keeps its blur with the broken-picture symbol, and a tap tries again. At 320 pt.
    func testN12PicturesNeverBlank() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", "5555", "-FardeskSlowPictures", "YES"])
        let blur = element("attachment-blur")
        check(blur.waitForExistence(timeout: 8), "197: the blur of a measured picture shows before the picture")
        bringIntoSight(blur)
        let reserved = blur.frame
        note("197 blur frame \(reserved)")
        shot("N12-01 blur at once, size reserved, 320 pt")
        let picture = element("attachment-thumbnail")
        check(picture.waitForExistence(timeout: 10), "197: the picture arrives after the slow demo fetch")
        Thread.sleep(forTimeInterval: 0.4)
        check(picture.frame.size == reserved.size, "197: the picture takes exactly the reserved size (\(picture.frame) against \(reserved))")
        shot("N12-02 the picture faded in, nothing moved")

        launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", "5555", "-FardeskFailPictures", "YES"])
        check(blur.waitForExistence(timeout: 8), "197: the blur shows while the picture is tried")
        bringIntoSight(blur)
        let failedSize = blur.frame
        let retry = element("attachment-retry")
        check(retry.waitForExistence(timeout: 20), "197: after the automatic tries the picture says it could not load")
        check(retry.frame.size == failedSize.size, "197: a failed picture keeps its size and its blur")
        shot("N12-03 failed: blur kept, broken-picture symbol at 60 %")
        if retry.exists, retry.isHittable { retry.tap() }
        check(blur.waitForExistence(timeout: 3), "197: a tap on a failed picture tries again")
        shot("N12-04 tried again")
    }

    /// Swipes the feed down (to older rows) until the element is on screen, at most four times.
    func bringIntoSight(_ target: XCUIElement) {
        for _ in 0..<4 where !(target.exists && target.isHittable) {
            app.swipeDown()
            Thread.sleep(forTimeInterval: 0.5)
        }
    }

    func sendInComposer(_ text: String) {
        let field = element("composer-field")
        guard field.waitForExistence(timeout: 8) else { fail("185: composer-field"); return }
        field.tap()
        field.typeText(text)
        if !tap(id: "send-button", wait: 2) { fail("185: the send button") }
    }

    func waitUntilGone(_ target: XCUIElement, timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while target.exists, Date() < deadline { Thread.sleep(forTimeInterval: 0.2) }
        return !target.exists
    }
}

// MARK: Measured rows (ticket 174)

/// Every row the builder measured is drawn exactly as tall as measured, within one pixel. The app's debug size audit
/// compares each measured row with its drawn height (`FeedSizeAudit`) and shows its counts to the tests as
/// `feed-size-checks` and `feed-size-misses`; a miss is also a "ui" event with both heights.
extension FlowTourUITests {
    private static let measuredChatRows = 400
    private static let measuredSwipes = 80

    /// A count of the size audit, or nil when the probe is not there.
    private func auditCount(_ id: String) -> Int? {
        let probe = element(id)
        guard probe.waitForExistence(timeout: 5) else { return nil }
        return Int(probe.label.filter(\.isNumber))
    }

    /// 174: the long chat with all its rows in the feed (tables, code, bold, fences, emoji, long addresses), 320 pt wide,
    /// scrolled from the end to its first row and back so every lazy row is laid out: zero misses. Again at a large
    /// accessibility text size.
    func testN10MeasuredRows() {
        defer { failOnFailedChecks() }
        measuredRows(textSize: [])
        measuredRows(textSize: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"])
    }

    private func measuredRows(textSize: [String]) {
        let name = textSize.isEmpty ? "320 pt" : "320 pt, accessibility text size L"
        let rows = Self.measuredChatRows
        launchDemo(["-FardeskWidth", "320", "-FardeskLongChat", "\(rows)", "-FardeskFirstPage", "\(rows + 10)"] + textSize)
        guard tapLongChatRow() else { return }
        let last = staticText(beginning: Self.ownLast)
        check(last.waitForExistence(timeout: 10), "174 \(name): the chat opened on its newest row")
        let start = staticText(beginning: "Long chat start marker")
        for _ in 0..<Self.measuredSwipes where !inSight(start) { app.swipeDown(velocity: .fast) }
        check(inSight(start), "174 \(name): scrolled up to the first row of the chat")
        shot("N10 \(name) first row")
        for _ in 0..<Self.measuredSwipes where !inSight(last) { app.swipeUp(velocity: .fast) }
        Thread.sleep(forTimeInterval: 1)
        let checked = auditCount("feed-size-checks") ?? 0
        let misses = auditCount("feed-size-misses")
        note("174 \(name): \(checked) measured rows checked against their drawn height, misses \(misses.map(String.init) ?? "unknown")")
        check(checked >= rows / 2, "174 \(name): the size audit checked \(checked) rows, expected most of the \(rows) rows of the chat")
        check(misses == 0, "174 \(name): \(misses.map(String.init) ?? "unknown") rows drawn at another height than measured (the 'feed.size' ui events say which)")
        shot("N10 \(name) newest row")
    }
}
