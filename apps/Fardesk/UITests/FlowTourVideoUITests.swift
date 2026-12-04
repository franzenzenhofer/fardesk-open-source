import XCTest

/// The video of how the app works (owner, 2026-12-02: "we will need a video of how the app works"). One walk through the
/// main story on the demo: the list of chats on several computers, a working chat, an approval, a question, a plan, a new
/// chat, and the list again.
///
/// The film is cut by marks, not by the test's speed (element lookups on a busy simulator take seconds). Each step has a
/// BEFORE mark (the screen the step is about, before its action) and an AFTER mark (the action is done and its result is
/// on screen); the walk ends with an END mark. A mark is a line `VIDEO-MARK <kind> <step> <seconds since 1970> <caption>`
/// and a screenshot named `VIDEO-SHOT <kind> <step>`, both kept in the result bundle. The video script of the demo tools
/// finds each screenshot in the screen recording, keeps the film from shortly before BEFORE to shortly after AFTER, and
/// shortens every still stretch, so the way between two steps (back to the list, scrolling to the next chat) and the
/// waits of the test are not in the film. The look of the store pictures: live cards, no demo notice. A step it cannot
/// reach fails the test, so a broken walk never becomes a video.
extension FlowTourUITests {
    /// The captions, one plain line per step, in the order of the walk.
    static let videoCaptions = [
        "Your chats on all your computers.",
        "A working chat shows what it does.",
        "Claude asks before it runs a command.",
        "Tap Allow, and it goes on.",
        "Claude asks you a question.",
        "Pick your answers and send them.",
        "Claude shows its plan first.",
        "Approve the plan with one tap.",
        "Start a new chat on any computer.",
        "Pick the folder to work in.",
        "Write the first message.",
        "Back in the list: fewer chats need you.",
    ]

    /// The demo chats of the walk, by their full ids (an exact identifier is the cheapest lookup), and whether each lies
    /// further down the list than the one before it (the machines are listed alphabetically: Build server, Laptop, Studio).
    private static let videoWorkingChat = "11111111-1111-4111-8111-111111111111"   // Studio
    private static let videoApprovalChat = "55555555-5555-4555-8555-555555555555"  // Laptop
    private static let videoQuestionChat = "77777777-7777-4777-8777-777777777777"  // Build server
    private static let videoPlanChat = "b0b0b0b0-b0b0-4b0b-80b0-b0b0b0b0b0b0"      // Laptop

    func testVideoHowTheAppWorks() {
        defer { failOnFailedChecks() }
        launchDemo(["-FardeskStorePictures", "YES"])
        check(rows.firstMatch.waitForExistence(timeout: 20), "video: the list of chats")
        let window = app.windows.firstMatch.frame
        videoPause(1.5)

        videoMark(.before, 1)
        videoScroll(0.35, slowly: true)
        videoPause(1)
        videoScroll(-0.35, slowly: true)
        videoPause(1)
        videoMark(.after, 1)

        guard let working = videoReveal(Self.videoWorkingChat, down: true, in: window) else { return }
        videoMark(.before, 2)
        working.tap()
        check(element("working-line").waitForExistence(timeout: 6), "video: the working line of a working chat")
        videoPause(1.5)
        videoMark(.after, 2)

        videoBack()
        guard let approval = videoReveal(Self.videoApprovalChat, down: false, in: window) else { return }
        videoMark(.before, 3)
        approval.tap()
        let allow = app.buttons["Allow"].firstMatch
        check(allow.waitForExistence(timeout: 6), "video: Allow on the approval card")
        videoPause(1)
        videoMark(.after, 3)

        videoMark(.before, 4)
        allow.tap()
        videoPause(1.5)
        videoMark(.after, 4)

        videoBack()
        guard let question = videoReveal(Self.videoQuestionChat, down: false, in: window) else { return }
        videoMark(.before, 5)
        question.tap()
        let card = element("question-card")
        check(card.waitForExistence(timeout: 6), "video: the question card")
        videoPause(1)
        videoMark(.after, 5)

        videoMark(.before, 6)
        for option in ["Send", "Blog"] {
            let button = card.buttons[option].firstMatch
            check(button.exists, "video: the answer \(option)")
            if button.exists { button.tap() }
            videoPause(0.8)
        }
        // Below the last answer, out of sight: a plain tap scrolls it into view first (the helper `tap(id:)` would not).
        let sendAnswers = element("question-send-answers")
        check(sendAnswers.waitForExistence(timeout: 3), "video: Send answers")
        if sendAnswers.exists { sendAnswers.tap() }
        videoPause(1.5)
        videoMark(.after, 6)

        videoBack()
        guard let plan = videoReveal(Self.videoPlanChat, down: true, in: window) else { return }
        videoMark(.before, 7)
        plan.tap()
        check(element("plan-text").waitForExistence(timeout: 6), "video: the plan")
        videoPause(1)
        videoMark(.after, 7)

        videoMark(.before, 8)
        check(tap(id: "plan-approve_manual", wait: 3), "video: Yes, manually approve edits")
        videoPause(1.5)
        videoMark(.after, 8)

        videoBack()
        videoMark(.before, 9)
        check(tap(id: "new-session-button", wait: 6), "video: New")
        check(element("start-session-button").waitForExistence(timeout: 4), "video: the New chat sheet")
        videoPause(0.8)
        if element("new-session-machine-picker").exists {
            check(tap(id: "new-session-machine-picker") && tap(label: "Studio", wait: 3), "video: the computer Studio")
        }
        videoPause(1)
        videoMark(.after, 9)

        videoMark(.before, 10)
        check(tap(id: "new-session-folder"), "video: the folder row")
        let field = element("folder-finder-field")
        check(field.waitForExistence(timeout: 4), "video: Find a folder")
        field.tap()
        field.typeText("recipe\n")
        check(tap(id: "folder-row-~/code/recipe-box", wait: 4), "video: a tap on the folder recipe-box")
        videoPause(1)
        videoMark(.after, 10)

        videoMark(.before, 11)
        check(tap(id: "start-session-button"), "video: Create chat")
        let composer = element("composer-field")
        check(composer.waitForExistence(timeout: 6), "video: the new chat opens on its composer")
        composer.tap()
        composer.typeText("Add a shopping list")
        check(tap(id: "send-button", wait: 3), "video: the first message is sent")
        videoPause(2)
        videoMark(.after, 11)

        videoMark(.before, 12)
        videoBack()
        // Back at the top of the list: two calm drags (the second one ends at the top edge).
        videoScroll(-0.5, slowly: true)
        videoScroll(-0.5, slowly: true)
        videoPause(1.5)
        videoMark(.after, 12)
        videoPause(2)
        videoMark(.end, 13)
    }

    // MARK: Helpers of the video walk

    private enum VideoMark: String {
        case before = "BEFORE", after = "AFTER", end = "END"
    }

    /// The line and the screenshot of one mark. The line carries the caption of the step (none for END).
    private func videoMark(_ kind: VideoMark, _ step: Int) {
        let caption = step <= Self.videoCaptions.count ? Self.videoCaptions[step - 1] : ""
        let line = String(format: "VIDEO-MARK %@ %d %.3f %@", kind.rawValue, step, Date().timeIntervalSince1970, caption)
        print(line)
        let text = XCTAttachment(string: line)
        text.name = "VIDEO-MARK \(kind.rawValue) \(step)"
        text.lifetime = .keepAlways
        add(text)
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "VIDEO-SHOT \(kind.rawValue) \(step)"
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func videoPause(_ seconds: TimeInterval) {
        Thread.sleep(forTimeInterval: seconds)
    }

    private func videoRow(_ id: String) -> XCUIElement {
        app.descendants(matching: .any)["session-row-\(id)"]
    }

    /// One drag over a share of the window height; positive shows what lies further down. The hold at the end keeps the
    /// list from gliding on, so a drag moves the list by its own length.
    private func videoScroll(_ share: CGFloat, slowly: Bool = false) {
        let limited = max(-0.6, min(0.6, share))
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5 + limited / 2))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5 - limited / 2))
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: slowly ? .slow : .default, thenHoldForDuration: 0.3)
    }

    /// Scrolls the list until the row stands in its upper middle, by as far as its frame says; a row the list has not made
    /// yet lies in the direction given. This happens between two steps and is not in the film.
    private func videoReveal(_ id: String, down: Bool, in window: CGRect) -> XCUIElement? {
        let row = videoRow(id)
        let target = window.minY + window.height * 0.4
        for _ in 0..<8 {
            if row.exists {
                let offset = row.frame.midY - target
                if abs(offset) < window.height * 0.15, row.isHittable { return row }
                videoScroll(offset / window.height)
            } else {
                videoScroll(down ? 0.5 : -0.5)
            }
        }
        let found = row.exists && row.isHittable
        check(found, "video: the list row of the chat \(id)")
        return found ? row : nil
    }

    /// Back from a chat to the list: the first button of the navigation bar.
    private func videoBack() {
        let back = app.navigationBars.buttons.element(boundBy: 0)
        if back.exists { back.tap() } else { close() }
        videoPause(0.5)
    }
}
