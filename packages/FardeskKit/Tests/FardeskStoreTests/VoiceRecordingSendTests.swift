import Foundation
import Testing
@testable import FardeskStore

/// One send rule that knows the recording (#413): Stop and send with no words but a usable recording sends it; a
/// recording that cannot be sent stays in the composer; a pending recording keeps Send live after the words are deleted.
extension VoiceRecordingTests {
    struct Item: Identifiable, Sendable {
        let id = UUID()
    }

    typealias Contents = ComposerContents<Item, Item>

    static func clip(_ bytes: Int = 64) -> VoiceClip {
        VoiceClip(name: "voice-1a2b3c4d.m4a", data: Data(repeating: 3, count: bytes))
    }

    @Test func aBlankComposerSendsNothing() {
        let field = Contents(text: "  \n")
        #expect(!field.canSend(ready: true))
        #expect(field.afterStopAndSend(audioFailed: false, ready: true) == .nothing)
        #expect(!ComposerSendRule.canSend(text: "", attachmentCount: 0, hasAudio: false))
    }

    /// Stop and send with no recognised words: the recording alone is a message, under the attachments-only line.
    @Test func aRecordingAloneIsSentAsAnAttachmentsOnlyMessage() {
        var field = Contents()
        let clip = Self.clip()
        field.voice.commit(clip)
        #expect(field.canSend(ready: true))
        #expect(field.afterStopAndSend(audioFailed: false, ready: true) == .send)
        let sent = field.takeForSend()
        #expect(sent.clip == clip && sent.text.isEmpty && field.voice.isEmpty)
        let attachment = OutgoingAttachment(source: .data(clip.data), mediaType: VoiceClip.mediaType, filename: clip.name)
        #expect(OutgoingMessage(text: sent.text, attachments: [attachment]).textToSend == OutgoingMessage.attachmentsOnlyText)
    }

    @Test func wordsAndTheRecordingGoTogether() {
        var field = Contents(text: "run the tests")
        field.voice.commit(Self.clip())
        #expect(field.afterStopAndSend(audioFailed: false, ready: true) == .send)
        let sent = field.takeForSend()
        #expect(sent.text == "run the tests" && sent.clip != nil)
    }

    /// The recording could not be read: its words are not sent without it, they stay in the field with the line that
    /// says why. A draft still loading keeps everything too.
    @Test func anUnreadableRecordingOrALoadingDraftKeepsEverythingInTheComposer() {
        let words = Contents(text: "hello")
        #expect(words.afterStopAndSend(audioFailed: true, ready: true) == .keepPending)
        var audio = Contents()
        audio.voice.commit(Self.clip())
        #expect(audio.afterStopAndSend(audioFailed: false, ready: false) == .keepPending)
        #expect(!audio.canSend(ready: false))
        #expect(VoiceClipCheck.refusal(byteCount: 0) == "The voice recording is empty.")
        #expect(VoiceClipCheck.refusal(byteCount: 20_000_001) == "The voice recording is 20.0 MB; the limit is 20 MB.")
        #expect(VoiceClipCheck.refusal(byteCount: 1) == nil)
    }

    /// The edit path: the words are deleted, the attached recording still enables Send; removing it too leaves nothing.
    @Test func aPendingRecordingKeepsSendLiveUntilItIsRemoved() {
        var field = Contents(text: "transcript")
        let clip = Self.clip()
        field.voice.commit(clip)
        field.text = ""
        #expect(field.canSend(ready: true))
        field.voice.remove(clip.id)
        #expect(!field.canSend(ready: true))
    }

    /// A refused message's recording comes back pending, never into a temporary folder.
    @Test func aRefusedSendPutsTheRecordingBack() {
        var field = Contents(text: "note")
        let clip = Self.clip()
        field.voice.commit(clip)
        let sent = field.takeForSend()
        field.text = "typed since"
        let notKept = field.restoreFailed(sent)
        #expect(notKept == 0)
        #expect(field.voice.clips == [clip] && field.text == "note\ntyped since")
    }
}
