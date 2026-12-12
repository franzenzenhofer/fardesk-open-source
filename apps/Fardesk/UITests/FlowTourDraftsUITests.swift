import XCTest

/// #194, drafts kept per chat at 320 pt: what is typed and a picture attached stay when the chat is left and opened
/// again, and after the app restarts; a sent message leaves the field empty when the chat is opened again. The demo keeps
/// its drafts across the restart only with `-FardeskDemoDrafts` (`fresh` empties them first). Every check fails the test.
extension FlowTourUITests {
    private static let draftText = "a draft to keep"
    private static let draftChat = ["-FardeskWidth", "320", "-FardeskOpenSession", "2222"]

    private var draftPictures: Int {
        app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "remove-picture-")).count
    }

    private func waitForDraftPictures(_ count: Int, seconds: TimeInterval = 6) -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while draftPictures != count, Date() < deadline { Thread.sleep(forTimeInterval: 0.2) }
        return draftPictures == count
    }

    private func draftFieldText() -> String {
        let field = element("composer-field")
        guard field.waitForExistence(timeout: 8) else { return "<no composer>" }
        let value = field.value as? String ?? ""
        return value == field.placeholderValue ? "" : value
    }

    /// Back to the list, then the same chat again from its row.
    private func leaveAndOpenTheDraftChatAgain(_ step: String) {
        close()
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'session-row-2222'")).firstMatch
        _ = row.waitForExistence(timeout: 5)
        for _ in 0..<8 where !(row.exists && row.isHittable) { app.swipeUp() }
        guard row.exists, row.isHittable else { return check(false, "\(step): the list row of the chat") }
        row.tap()
    }

    func testN22DraftsAreKept() {
        defer { failOnFailedChecks() }
        launchDemo(Self.draftChat + ["-FardeskDemoDrafts", "fresh", "-FardeskComposerPicturesOnFocus", "1"])
        let field = element("composer-field")
        guard field.waitForExistence(timeout: 8) else { return check(false, "N22: the composer") }
        field.tap()
        field.typeText(Self.draftText)
        check(waitForDraftPictures(1), "N22: the demo picture is attached, \(draftPictures) shown")
        shot("N22-01 typed and a picture attached at 320 pt")

        leaveAndOpenTheDraftChatAgain("N22 back")
        check(draftFieldText() == Self.draftText, "N22: the text is back after leaving the chat, is '\(draftFieldText())'")
        check(waitForDraftPictures(1), "N22: the picture is back after leaving the chat, \(draftPictures) shown")
        shot("N22-02 the draft after leaving and opening the chat")

        launchDemo(Self.draftChat + ["-FardeskDemoDrafts", "keep"])
        check(draftFieldText() == Self.draftText, "N22: the text is back after a restart, is '\(draftFieldText())'")
        check(waitForDraftPictures(1), "N22: the picture is back after a restart, \(draftPictures) shown")
        shot("N22-03 the draft after a restart")

        check(tap(id: "send-button", wait: 4), "N22: the send button")
        leaveAndOpenTheDraftChatAgain("N22 after the send")
        check(draftFieldText().isEmpty, "N22: the field is empty after the send, is '\(draftFieldText())'")
        check(waitForDraftPictures(0), "N22: no picture after the send, \(draftPictures) shown")
        shot("N22-04 empty field after the send")
    }
}
