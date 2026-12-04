import XCTest

/// #202, small motion at 320 pt: the working line's dots pulse as a wave, "Copied" is a row in the chat it happened in
/// and goes by itself after about 4 s, and the upload ring turns until its total is known, then fills. Motion shows only
/// across shots: each pair is taken a moment apart. Every check fails the test.
extension FlowTourUITests {
    private func say(_ text: String) {
        let field = element("composer-field")
        guard field.waitForExistence(timeout: 8) else { return check(false, "N21: the composer") }
        field.tap()
        field.typeText(text)
        check(tap(id: "send-button", wait: 2), "N21: the send button")
    }

    func testN21SmallMotion() {
        defer { failOnFailedChecks() }
        // A reply that comes late keeps the chat working for a while: the working line shows its dots.
        launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", "2222"])
        say("late row please")
        let line = element("working-line")
        check(line.waitForExistence(timeout: 6), "N21: the working line under a working chat")
        shot("N21-01 working dots at 320 pt")
        Thread.sleep(forTimeInterval: 0.3)
        shot("N21-02 working dots a moment later: another dot is up")
        if line.exists { note("N21 working line says: \(line.label)") }

        // Copy Chat from the chat's menu: the notice is a row of this chat, not of the list.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.25)).tap()
        if tap(id: "session-actions"), tap(id: "action-copy-chat") {
            let notice = element("notice-row")
            check(notice.waitForExistence(timeout: 3), "N21: Copied shows in the chat it happened in")
            check(notice.label.contains("Copied the whole chat"), "N21: the notice names the copy, is \(notice.label)")
            shot("N21-03 Copied in the chat at 320 pt")
            let deadline = Date().addingTimeInterval(8)
            while notice.exists, Date() < deadline { Thread.sleep(forTimeInterval: 0.2) }
            check(!notice.exists, "N21: the notice goes by itself after about 4 s")
            shot("N21-04 the notice has gone")
        }

        // A picture on a slow link: the arc turns until the first bytes are counted, then fills from the top.
        launchDemo(["-FardeskWidth", "320", "-FardeskOpenSession", "2222", "-FardeskSlowUploads", "YES", "-FardeskComposerPictures", "1"])
        say("a picture for the ring")
        check(element("upload-cancel").waitForExistence(timeout: 6), "N21: the upload ring")
        shot("N21-05 upload ring as it pops in")
        Thread.sleep(forTimeInterval: 1.2)
        shot("N21-06 upload ring filling")
    }
}
