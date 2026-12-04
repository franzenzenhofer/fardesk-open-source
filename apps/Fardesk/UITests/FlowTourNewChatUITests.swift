import XCTest

/// Round 14, the New chat sheet (#216), a start that fails (#217) and Generate name (#224), on the demo at 320 pt. Every
/// check fails the test; every step keeps its screenshot. `-FardeskManyAgents YES` lists Claude, Codex and Pi on the
/// demo's Studio (the worst case: several agents, computers and homes), `-FardeskFailFirstStart YES` makes the first
/// start fail with words, and the demo's calls show as the probes `tapclock-demo.new` and `tapclock-demo.name`.
extension FlowTourUITests {
    private static let narrow = ["-FardeskWidth", "320", "-FardeskManyAgents", "YES"]
    private static let largeText = ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"]

    /// The count the demo reported for `name` ("new", "name"); 0 when it reported none.
    private func demoCalls(_ name: String) -> Int {
        let probe = element("tapclock-demo.\(name)")
        guard probe.waitForExistence(timeout: 6) else { return 0 }
        return Int(probe.label.filter(\.isNumber)) ?? 0
    }

    /// The whole element lies on screen, above the bottom edge of the window: it can be tapped without scrolling.
    private func onScreen(_ target: XCUIElement) -> Bool {
        target.exists && target.isHittable && target.frame.maxY <= app.windows.firstMatch.frame.maxY + 1
    }

    /// Opens a menu row of the sheet and taps one of its items.
    @discardableResult
    func choose(_ item: String, in menu: String) -> Bool {
        guard tap(id: menu) else { return false }
        return tap(label: item, wait: 3)
    }

    /// New, on the Studio (the computer with three agents and two homes).
    func openSheetOnStudio() -> Bool {
        guard tap(id: "new-session-button", wait: 8), element("start-session-button").waitForExistence(timeout: 4) else { return false }
        if element("new-session-machine-picker").exists { choose("Studio", in: "new-session-machine-picker") }
        return element("new-chat-agent-picker").waitForExistence(timeout: 4)
    }

    func sendFirstMessage(_ text: String) -> Bool {
        let field = element("composer-field")
        guard field.waitForExistence(timeout: 5) else { return false }
        field.tap()
        field.typeText(text)
        return tap(id: "send-button", wait: 2)
    }

    func testN16NewChatSheet() {
        defer { failOnFailedChecks() }
        launchDemo(Self.narrow + Self.largeText)
        guard openSheetOnStudio() else { return check(false, "N16: the New chat sheet on the Studio") }
        shot("N16-01 the sheet at 320 pt, large text, worst case")
        for row in ["new-chat-agent-picker", "new-session-machine-picker", "new-session-home-picker", "new-session-folder", "new-chat-mode-picker"] {
            check(element(row).exists, "N16: the row \(row) is in the sheet")
        }
        check(onScreen(element("start-session-button")), "N16: Create chat is in sight and hittable without scrolling")
        check(element("start-session-button").frame.height >= 56, "N16: Create chat is at least 56 pt high")
        check(app.textViews.count == 0, "N16: no text editor in the sheet")
        check(!element("new-chat-name").exists, "N16: the name is folded under Advanced")
        if tap(id: "new-chat-advanced") {
            shot("N16-02 Advanced unfolded")
            check(element("new-chat-name").waitForExistence(timeout: 2), "N16: Advanced holds the name")
            check(onScreen(element("start-session-button")), "N16: Create chat stays in sight with Advanced open")
        }
        check(tap(id: "start-session-button"), "N16: Create chat")
        check(element("composer-field").waitForExistence(timeout: 4), "N16: New, then Create chat opens the chat on its composer")
        check(element("new-chat-hint").exists, "N16: the empty chat says the first message goes here")
        shot("N16-03 the new Claude chat")
        close()
        // The sheet opens again with the last choices of the Studio: two taps are enough.
        guard tap(id: "new-session-button", wait: 8), element("start-session-button").waitForExistence(timeout: 4) else {
            return check(false, "N16: New again")
        }
        check(element("new-chat-agent-picker").exists, "N16: New opens on the Studio again")
        shot("N16-04 the sheet with the last choices")
        check(choose("Pi", in: "new-chat-agent-picker"), "N16: Pi can be chosen")
        check(!element("new-chat-mode-picker").waitForExistence(timeout: 1), "N16: Pi takes no mode: no Mode row")
        shot("N16-05 Pi chosen")
        check(tap(id: "start-session-button"), "N16: Create chat for Pi")
        check(element("composer-field").waitForExistence(timeout: 4), "N16: a Pi chat opens at once")
        check(demoCalls("new") == 1, "N16: a Pi chat is not created before its first message")
        shot("N16-06 the Pi chat before its first message")
        check(sendFirstMessage("Add a footer"), "N16: the first message of the Pi chat")
        Thread.sleep(forTimeInterval: 3)
        check(demoCalls("new") == 2, "N16: the first message created the Pi chat")
        check(!element("new-chat-failure").exists, "N16: the Pi start did not fail")
        shot("N16-07 the Pi chat after its first message")
    }

    func testN17FailedStartHasAWayOn() {
        defer { failOnFailedChecks() }
        launchDemo(Self.narrow + ["-FardeskFailFirstStart", "YES"])
        guard openSheetOnStudio() else { return check(false, "N17: the New chat sheet on the Studio") }
        check(choose("Pi", in: "new-chat-agent-picker"), "N17: Pi chosen")
        check(tap(id: "start-session-button"), "N17: Create chat")
        check(sendFirstMessage("Add a footer"), "N17: the first message")
        let card = element("new-chat-failure")
        guard card.waitForExistence(timeout: 8) else { return check(false, "N17: the failure shows in the chat") }
        check(element("new-chat-failure-reason").label.contains("Pi ended while starting"), "N17: the reason in words")
        for action in ["new-chat-try-again", "new-chat-change", "new-chat-start-with-claude", "new-chat-start-with-codex", "new-chat-close"] {
            check(element(action).exists, "N17: the way on \(action)")
        }
        let composer = element("composer-field")
        check(composer.exists, "N17: the composer stays")
        check(card.frame.maxY <= composer.frame.minY + 1, "N17: the failure is above the composer")
        shot("N17-01 a failed start with its ways on, 320 pt")
        if tap(id: "new-chat-change") {
            check(app.navigationBars["Change the new chat"].waitForExistence(timeout: 3), "N17: Change something opens the sheet")
            let agent = element("new-chat-agent-picker")
            check("\(agent.label) \(agent.value as? String ?? "")".contains("Pi"), "N17: the sheet is filled in as it was (Pi)")
            shot("N17-02 Change something: the sheet as it was")
            close()
        }
        check(tap(id: "new-chat-try-again", wait: 3), "N17: Try again")
        check(waitGone(card), "N17: Try again starts the chat")
        check(demoCalls("new") == 2, "N17: Try again sent one new start")
        shot("N17-03 after Try again")
    }

    /// Round 15 row 3.3 (#218): the failed start names a failure record, so its card offers "Report to the
    /// Coordinator". One tap: the demo's Coordinator is off, so a helper chat starts on the Studio; the control then
    /// says "Reported", and a tap on it opens that chat and sends nothing.
    func testN25ReportAFailedStart() {
        defer { failOnFailedChecks() }
        launchDemo(Self.narrow + ["-FardeskFailFirstStart", "YES"])
        guard openSheetOnStudio() else { return check(false, "N25: the New chat sheet on the Studio") }
        check(choose("Pi", in: "new-chat-agent-picker"), "N25: Pi chosen")
        check(tap(id: "start-session-button"), "N25: Create chat")
        check(sendFirstMessage("Add a footer"), "N25: the first message")
        guard element("new-chat-failure").waitForExistence(timeout: 8) else { return check(false, "N25: the failure shows in the chat") }
        let report = element("failure-report")
        check(report.waitForExistence(timeout: 3), "N25: the card offers Report")
        check(report.label.contains("Report to the Coordinator"), "N25: the words, are \(report.label)")
        check(element("new-chat-try-again").exists && element("new-chat-close").exists, "N25: Try again and Close stay")
        shot("N25-01 a failed start with Report, 320 pt")
        let starts = demoCalls("new")
        check(reach("failure-report"), "N25: Report")
        let reported = element("failure-reported")
        check(reported.waitForExistence(timeout: 8), "N25: the control says Reported")
        check(!element("failure-report").exists, "N25: no second Report")
        check(demoCalls("new") == starts + 1, "N25: one helper chat started on the Studio")
        shot("N25-02 Reported, 320 pt")
        check(reach("failure-reported"), "N25: a tap on Reported")
        check(app.staticTexts["Report: could not create the chat"].waitForExistence(timeout: 6), "N25: the helper chat opens")
        check(demoCalls("new") == starts + 1, "N25: the tap on Reported sent nothing")
        shot("N25-03 the helper chat that got the report")
    }

    /// 250: a chat whose start failed stays in the list as "Could not start", with its first message kept, and the
    /// chat itself says why under the first message. Never seen on a screen before this test.
    func testN38AFailedStartShowsInTheListAndUnderTheMessage() {
        defer { failOnFailedChecks() }
        launchDemo(Self.narrow + ["-FardeskFailFirstStart", "YES"])
        guard openSheetOnStudio() else { return check(false, "N38: the New chat sheet on the Studio") }
        check(choose("Pi", in: "new-chat-agent-picker"), "N38: Pi chosen")
        check(tap(id: "start-session-button"), "N38: Create chat")
        shot("N38-01 the new chat before its first message")
        check(sendFirstMessage("Add a footer"), "N38: the first message")
        guard element("new-chat-failure").waitForExistence(timeout: 8) else { return check(false, "N38: the failure shows in the chat") }
        shot("N38-02 the failed start in the chat: the reason, the ways on, the words under the first message")
        close()
        let failedRow = app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier BEGINSWITH 'session-row-' AND label CONTAINS 'Could not start'")).firstMatch
        for _ in 0..<6 where !(failedRow.exists && failedRow.isHittable) { app.swipeUp() }
        check(failedRow.waitForExistence(timeout: 6), "N38: the list shows the chat as Could not start")
        shot("N38-03 the list with the chat that could not start")
        if failedRow.exists, failedRow.isHittable {
            failedRow.tap()
            check(element("new-chat-failure").waitForExistence(timeout: 6), "N38: a tap on that row opens the chat with its failure card again")
            shot("N38-04 back in the chat: the card is still there")
        }
    }

    func testN18GenerateName() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskWidth", "320"])
        guard rows.firstMatch.waitForExistence(timeout: 8) else { return check(false, "N18: a chat row") }
        rows.firstMatch.tap()
        guard tap(id: "session-actions"), tap(label: "Edit chat") else { return check(false, "N18: Edit chat") }
        let button = element("generate-name-button")
        guard button.waitForExistence(timeout: 4) else { return check(false, "N18: Generate name in the info sheet") }
        check(button.label.contains("Generate name"), "N18: the button says Generate name, is \(button.label)")
        shot("N18-01 Generate name at 320 pt")
        let field = element("label-name-field")
        let before = field.value as? String ?? ""
        button.tap()
        let named = NSPredicate(format: "value != %@ AND value != ''", before)
        check(XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: named, object: field)], timeout: 8) == .completed, "N18: the field shows the name")
        shot("N18-02 the generated name")
        close()
        check(demoCalls("name") == 1, "N18: one name request")
        check(demoCalls("new") == 0, "N18: no chat created")
        check(element("session-actions").waitForExistence(timeout: 3), "N18: the same chat stays open")
    }

    /// Find a folder (#214) on the demo's Studio at 320 pt: the start list, a path that is not there, a walk down from
    /// Home by three taps on the arrows, a name, a walk down to a folder with nothing inside, Use this folder, Create chat.
    func testN19FolderFinder() {
        defer { failOnFailedChecks() }
        launchDemo(Self.narrow)
        guard openSheetOnStudio(), tap(id: "new-session-folder") else { return check(false, "N19: the folder row on the Studio") }
        let field = element("folder-finder-field")
        guard field.waitForExistence(timeout: 3) else { return check(false, "N19: Find a folder opens under the folder row") }
        check(element("folder-row-~").exists, "N19: the usual place Home is in the start list")
        check(app.staticTexts["Most used"].exists && app.staticTexts["Places"].exists, "N19: the start list has its two groups")
        shot("N19-01 Find a folder, nothing typed: most used, then the places")
        field.tap()
        field.typeText("~/code/nope\n")
        let words = element("folder-finder-words")
        check(words.waitForExistence(timeout: 4) && words.label.contains("is not a folder on Studio"), "N19: a missing path says so")
        shot("N19-02 a path that is not there")
        check(tap(id: "folder-finder-clear"), "N19: Clear")
        for (step, row) in ["~", "~/code", "~/code/recipe-box"].enumerated() {
            check(reach("folder-open-\(row)"), "N19: arrow \(step + 1) from Home opens \(row)")
        }
        check(element("folder-row-~/code/recipe-box/web").waitForExistence(timeout: 4), "N19: three taps from Home list the folders of recipe-box")
        check(field.value as? String == "~/code/recipe-box/", "N19: the path of the walk is in the field")
        shot("N19-03 three taps down from Home")
        check(tap(id: "folder-finder-clear"), "N19: Clear again")
        field.tap()
        field.typeText("recipe\n")
        check(reach("folder-open-~/code/recipe-box"), "N19: the name finds recipe-box, and its arrow walks down into it")
        shot("N19-04 found by name, walked into")
        check(reach("folder-open-~/code/recipe-box/web") && reach("folder-open-~/code/recipe-box/web/components"), "N19: two arrows further down")
        check(element("folder-finder-words").waitForExistence(timeout: 4), "N19: a folder with nothing inside says so")
        shot("N19-05 a folder with no folders inside")
        check(reach("folder-finder-use"), "N19: Use this folder")
        check(element("new-session-folder").label.contains("components"), "N19: the folder row shows the picked folder")
        shot("N19-06 the picked folder")
        check(tap(id: "start-session-button"), "N19: Create chat")
        check(element("composer-field").waitForExistence(timeout: 4), "N19: the chat opens in the picked folder")
        check(demoCalls("new") == 1, "N19: one chat was created")
        shot("N19-07 the new chat")
    }

    /// A tap on a folder chooses it (owner, 2026-12-01: "if we select one, that one is chosen"): a usual place, a
    /// folder found by name, and a folder one arrow down; each tap closes Find a folder and shows the folder in its row.
    func testN37ATapOnAFolderChoosesIt() {
        defer { failOnFailedChecks() }
        launchDemo(Self.narrow)
        guard openSheetOnStudio(), tap(id: "new-session-folder") else { return check(false, "N37: the folder row on the Studio") }
        let field = element("folder-finder-field")
        guard field.waitForExistence(timeout: 3) else { return check(false, "N37: Find a folder opens") }
        shot("N37-01 the start list: each folder with its arrow")
        let place = element("folder-row-~/code")
        for _ in 0..<6 where !place.waitForExistence(timeout: 2) { app.swipeUp(velocity: .slow) }
        check(element("folder-open-~/code").exists, "N37: a place has its arrow to open it")
        check(reach("folder-row-~/code"), "N37: a tap on the place ~/code")
        check(waitGone(field), "N37: the tap closed Find a folder")
        check(element("new-session-folder").label.contains("code"), "N37: the folder row shows ~/code")
        shot("N37-02 one tap on a place chose it")
        check(tap(id: "new-session-folder") && field.waitForExistence(timeout: 3), "N37: Find a folder again")
        field.tap()
        field.typeText("recipe\n")
        check(reach("folder-row-~/code/recipe-box"), "N37: a tap on the folder found by name")
        check(waitGone(field), "N37: the tap closed Find a folder")
        check(element("new-session-folder").label.contains("recipe-box"), "N37: the folder row shows recipe-box")
        check(!element("folder-finder-use").exists, "N37: no second step to take it")
        shot("N37-03 one tap on a found folder chose it")
        check(tap(id: "new-session-folder") && field.waitForExistence(timeout: 3), "N37: Find a folder a third time")
        check(tap(id: "folder-finder-clear"), "N37: Clear")
        check(reach("folder-open-~"), "N37: the arrow of Home opens it")
        check(element("folder-finder-use").waitForExistence(timeout: 4), "N37: Use this folder stays for the folder being shown")
        check(element("folder-row-~/code").waitForExistence(timeout: 4), "N37: the folders inside Home are listed")
        shot("N37-04 Home opened by its arrow")
        check(reach("folder-row-~/notes"), "N37: a tap on a folder inside Home")
        check(waitGone(field), "N37: the tap closed Find a folder")
        check(element("new-session-folder").label.contains("notes"), "N37: the folder row shows notes")
        shot("N37-05 one tap one level down chose it")
        check(tap(id: "start-session-button"), "N37: Create chat")
        check(element("composer-field").waitForExistence(timeout: 4), "N37: the chat opens")
        let created = demoCalls("new")
        check(created == 1, "N37: one chat was created (the demo counted \(created))")
        shot("N37-06 the new chat")
    }

    /// Scrolls until the element can be tapped (the list of the finder can run under the keyboard at 320 pt), then taps it.
    private func reach(_ id: String) -> Bool {
        let target = element(id)
        // The list is lazy: a row far below the Create chat bar is not there until the list is scrolled to it.
        for _ in 0..<6 where !target.waitForExistence(timeout: 2) { app.swipeUp(velocity: .slow) }
        guard target.exists else { return tap(id: id) }
        // "Hittable" is not enough in the New chat sheet: a row under the Create chat bar counts as hittable, and a tap
        // on it lands on the bar (the first simulator run of the folder finder created a chat that way). So the row
        // must stand above the bar.
        let bar = element("start-session-button")
        let covered = { bar.exists && target.exists && target.frame.maxY > bar.frame.minY - 4 }
        for _ in 0..<5 where !target.isHittable || covered() { app.swipeUp(velocity: .slow) }
        guard !covered() else { check(false, "the row \(id) can be scrolled clear of the Create chat bar"); return false }
        return tap(id: id, wait: 1)
    }

    private func waitGone(_ target: XCUIElement) -> Bool {
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: target)
        return XCTWaiter().wait(for: [gone], timeout: 8) == .completed
    }
}
