import FardeskTestDaemon
import Foundation
import Testing
@testable import FardeskStore

/// An attachment import (a slow photo or file still being read back) keeps every send path off (#548): Send, Return and
/// Stop and send wait, typing stays available, and a result that ends after its chat was left never lands anywhere.
@MainActor
struct ComposerImportTests {
    /// The same plain pictures, files and chats as the restore gate (#414), which waits the same way.
    typealias Item = DraftRestoreGateTests.Item
    typealias Contents = DraftRestoreGateTests.Contents

    private let chat = DraftKey.chat(machineID: UUID(), sessionID: "import")
    private let other = DraftKey.chat(machineID: UUID(), sessionID: "left")

    @Test func anImportBlocksEverySendPathUntilItEndsOnItsOwnChat() {
        var field = Contents(text: "hurry up")
        let token = field.beginImport(for: chat)
        #expect(field.isImporting)
        #expect(!field.canSend(ready: true), "Send and Return wait while an import runs")
        #expect(field.afterStopAndSend(audioFailed: false, ready: true) == .nothing, "Stop and send waits too")
        let landed = field.endImport(token, current: chat)
        #expect(landed, "the import that belongs here ends")
        #expect(!field.isImporting)
        #expect(field.canSend(ready: true))
    }

    @Test func aLateImportOfALeftChatIsDroppedAndEndsTheWait() {
        var field = Contents(text: "hurry up")
        let token = field.beginImport(for: chat)
        let landed = field.endImport(token, current: other)
        #expect(!landed, "a left chat's import never lands")
        #expect(!field.isImporting, "its wait ends")
        #expect(field.canSend(ready: true), "the next chat may send")
    }

    @Test func cancelledImportsEndAndDropTheirLateResults() {
        var field = Contents(text: "hurry up")
        let token = field.beginImport(for: chat)
        _ = field.beginImport(for: chat)
        #expect(field.imports.count == 2)
        field.cancelImports()
        #expect(!field.isImporting)
        let late = field.endImport(token, current: chat)
        #expect(!late, "a cancelled import's late end is dropped")
        #expect(field.canSend(ready: true))
    }

    @Test func importsOfDifferentChatsCountSeparately() {
        var gate = AttachmentImports()
        let a = gate.begin(for: chat)
        let b = gate.begin(for: other)
        #expect(gate.count == 2)
        let first = gate.end(a, current: other)
        #expect(!first && gate.count == 1, "an import ends only for the chat it belongs to")
        let second = gate.end(b, current: other)
        #expect(second)
        #expect(gate.isEmpty)
    }

    @Test func typingAndAttachmentsStayAvailableWhileImporting() {
        var field = Contents(text: "hi")
        let token = field.beginImport(for: chat)
        field.text = "hi, more words"
        _ = field.attachments.add(pictures: [Item(id: UUID())])
        let landed = field.endImport(token, current: chat)
        #expect(landed)
        #expect(field.text == "hi, more words", "typing made while importing is untouched")
        #expect(field.attachments.count == 1)
    }
}