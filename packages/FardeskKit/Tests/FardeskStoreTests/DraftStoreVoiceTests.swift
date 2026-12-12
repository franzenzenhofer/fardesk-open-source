import FardeskModels
import Foundation
import Testing
@testable import FardeskStore

/// Recordings belong to the draft (#415): kept with it across leaving the chat and a restart while "Attach voice
/// recording" is on, gone with it on send, discard, retention and sign-out, and never written while it is off.
extension DraftStoreTests {
    private static let voiceChat = DraftKey.chat(machineID: UUID(), sessionID: "v1")
    private static let voiceOther = DraftKey.chat(machineID: UUID(), sessionID: "v2")

    static func clip(_ bytes: Int = 16) -> VoiceClip {
        VoiceClip(name: "voice-1a2b3c4d.m4a", data: Data(repeating: 9, count: bytes))
    }

    @Test func aRecordingStaysWithItsOwnDraftAcrossARestart() async throws {
        let folder = Self.folder()
        let clip = Self.clip()
        let first = await Self.store(folder)
        first.keep(ComposerDraft(text: "edited", attachments: [clip.draftAttachment]), for: Self.voiceChat, keepsAudio: true)
        first.keep(ComposerDraft(text: "elsewhere"), for: Self.voiceOther, keepsAudio: true)
        Self.settle(first)

        let second = await Self.store(folder)
        let restored = try #require(await second.restore(Self.voiceChat))
        #expect(restored.draft.attachments.compactMap(VoiceClip.init) == [clip])
        #expect(await second.draft(Self.voiceOther)?.attachments.isEmpty == true, "only the original draft has it")
        #expect(folder.storedIDs() == [clip.id])
    }

    @Test func withAttachRecordingOffNothingOfTheRecordingIsWritten() async {
        let folder = Self.folder()
        let store = await Self.store(folder)
        store.keep(ComposerDraft(text: "words", attachments: [Self.clip().draftAttachment]), for: Self.voiceChat)
        Self.settle(store)
        #expect(folder.storedIDs().isEmpty && store.fileIDs(Self.voiceChat).isEmpty)
        store.keep(ComposerDraft(attachments: [Self.clip().draftAttachment]), for: Self.voiceOther)
        #expect(!store.hasDraft(Self.voiceOther), "a recording alone is no draft while it is not kept")
    }

    @Test func discardSendRetentionAndSignOutRemoveTheRecording() async {
        let folder = Self.folder()
        let store = await Self.store(folder, limit: 1_000)
        let clip = Self.clip()
        store.keep(ComposerDraft(text: "a", attachments: [clip.draftAttachment]), for: Self.voiceChat, keepsAudio: true)
        Self.settle(store)
        #expect(folder.storedIDs() == [clip.id])
        store.keep(ComposerDraft(text: "a"), for: Self.voiceChat, keepsAudio: true)
        Self.settle(store)
        #expect(folder.storedIDs().isEmpty, "removed from the composer: removed from disk")

        store.keep(ComposerDraft(text: "b", attachments: [clip.draftAttachment]), for: Self.voiceChat, keepsAudio: true)
        store.clear(Self.voiceChat)
        Self.settle(store)
        #expect(folder.storedIDs().isEmpty, "sent: the draft and its recording go")

        store.keep(ComposerDraft(text: "c", attachments: [Self.clip(2_000).draftAttachment]), for: Self.voiceChat, keepsAudio: true)
        Self.settle(store)
        #expect(store.text(Self.voiceChat) == "c" && store.fileIDs(Self.voiceChat).isEmpty, "over the retention limit the recording goes first")

        store.keep(ComposerDraft(text: "d", attachments: [clip.draftAttachment]), for: Self.voiceOther, keepsAudio: true)
        Self.settle(store)
        store.removeAll()
        #expect(folder.storedIDs().isEmpty && !store.hasDraft(Self.voiceOther), "sign-out wipes it")
    }

    /// Stored apart in the index: an older build reads the pictures and files and skips the recordings; an older index
    /// without recordings reads as before.
    @Test func theIndexStaysReadableForOlderBuildsAndReadsOlderIndexes() throws {
        let file = Self.file()
        let entry = DraftEntry(key: Self.voiceChat, text: "t", files: [file.record, Self.clip().draftAttachment.record], updated: Date(timeIntervalSince1970: 1))
        let data = try FardeskJSON.makeEncoder().encode(entry)
        let object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        let files = try #require(object["files"] as? [[String: Any]])
        #expect(files.map { $0["kind"] as? String } == ["file"], "older builds find only kinds they know")
        #expect((object["voice"] as? [Any])?.count == 1)
        #expect(try FardeskJSON.makeDecoder().decode(DraftEntry.self, from: data) == entry)

        var older = object
        older["voice"] = nil
        let olderEntry = try FardeskJSON.makeDecoder().decode(DraftEntry.self, from: JSONSerialization.data(withJSONObject: older))
        #expect(olderEntry.files == [file.record])
    }

    /// A dictation that ended after its chat was left goes into that chat's draft only, and moves no focus.
    @Test func aLateDictationLandsInItsOwnDraft() async {
        let store = await Self.store(nil)
        store.keep(ComposerDraft(text: "elsewhere"), for: Self.voiceOther)
        store.keep(ComposerDraft(text: "typed since"), for: Self.voiceChat)
        let clip = Self.clip()
        store.placeLateDictation("the late words", recording: clip.draftAttachment, for: Self.voiceChat)
        #expect(store.text(Self.voiceChat) == "typed since the late words", "nothing typed is replaced")
        #expect(store.fileIDs(Self.voiceChat) == [clip.id])
        #expect(store.text(Self.voiceOther) == "elsewhere" && store.fileIDs(Self.voiceOther).isEmpty)
        #expect(store.fillCount(Self.voiceChat) == 1 && !store.takeFocusRequest(Self.voiceChat))
    }

    /// Cancelling a new recording or a refused microphone never touches the pending one; a new recording replaces only
    /// the newest; a refused send with a newer recording keeps both, the refused one first; each message takes one.
    @Test func pendingRecordingsAreReplacedOnlyByARecordingThatExists() {
        var voice = PendingVoice()
        let first = Self.clip()
        let none = voice.commit(first)
        #expect(none == nil)
        var flow = VoiceComposerFlow()
        flow.start()
        _ = flow.finish(.cancel)
        #expect(voice.clips == [first], "a cancelled or refused new recording commits nothing")
        let second = Self.clip(32)
        let replaced = voice.commit(second)
        #expect(replaced == first && voice.clips == [second])
        let refused = Self.clip(48)
        voice.restoreFailed(refused)
        #expect(voice.clips == [refused, second])
        let taken = voice.take()
        #expect(taken == refused && voice.clips == [second], "one recording per message, the rest stay")
        let removed = voice.remove(second.id)
        #expect(removed == second && voice.isEmpty)
    }
}
