import FardeskStore
import Foundation
import Testing

struct VoiceRecordingTests {
    @Test func flowStartsOnceAndEndsOnce() {
        var flow = VoiceComposerFlow()
        let early = flow.finish(.send)
        #expect(early == nil)
        let started = flow.start()
        #expect(started)
        let again = flow.start()
        #expect(!again)
        #expect(flow.isRecording)
        let sent = flow.finish(.send)
        #expect(sent == .sendNow)
        #expect(!flow.isRecording)
        let late = flow.finish(.cancel)
        #expect(late == nil)
    }

    @Test func eachFinishMapsToItsOutcome() {
        for (finish, outcome) in [(VoiceFinish.send, VoiceOutcome.sendNow), (.edit, .moveToField), (.cancel, .discard)] {
            var flow = VoiceComposerFlow()
            flow.start()
            let result = flow.finish(finish)
            #expect(result == outcome)
        }
    }

    @Test func theMeterMapsMinus55ToSilenceAndMinus12ToAFullBar() {
        #expect(LevelHistory.level(rms: 0) == 0)
        #expect(LevelHistory.level(rms: Float(pow(10, -60.0 / 20))) == 0)
        #expect(abs(LevelHistory.level(rms: Float(pow(10, -33.5 / 20))) - 0.5) < 0.001)
        #expect(LevelHistory.level(rms: 1) == 1)
        #expect(LevelHistory.height(0) == LevelHistory.minHeight)
        #expect(LevelHistory.height(1) == LevelHistory.maxHeight)
    }

    @Test func olderBarsAreLighterAndTheNewestIsFull() {
        #expect(LevelHistory.opacity(at: 0) == LevelHistory.oldestOpacity)
        #expect(LevelHistory.opacity(at: LevelHistory.count - 1) == 1)
        #expect(LevelHistory.opacity(at: 10) < LevelHistory.opacity(at: 20))
    }

    @Test func theHistoryKeepsItsBarsNewestRightRisingFastFallingSlower() {
        var history = LevelHistory()
        #expect(history.levels.count == LevelHistory.count && history.levels.allSatisfy { $0 == 0 })
        history.sample(1)
        let rise = history.levels.last ?? 0
        #expect(rise > 0.6, "a 40 ms attack gets most of the way in one step")
        for _ in 0..<10 { history.sample(1) }
        history.sample(0)
        let fall = 1 - (history.levels.last ?? 0)
        #expect(fall > 0.2 && fall < rise, "a 120 ms release falls slower than it rose")
        #expect(history.levels.count == LevelHistory.count)
        #expect(history.levels.first == 0, "older samples move left and out")
    }

    @Test func aSentTextTheKeyboardPutBackIsClearedAndNewTypingStays() {
        let sent = "open this session as a visible terminal on the computer"
        #expect(ComposerSendRule.fieldAfterSend(current: sent, sent: sent).isEmpty)
        #expect(ComposerSendRule.fieldAfterSend(current: "", sent: sent).isEmpty)
        #expect(ComposerSendRule.fieldAfterSend(current: "next question", sent: sent) == "next question")
        #expect(ComposerSendRule.fieldAfterSend(current: sent + " more", sent: sent) == sent + " more")
        #expect(ComposerSendRule.fieldAfterSend(current: sent + " ", sent: sent).isEmpty, "the commit can add a space")
    }

    /// Fast typing with autocorrect (owner's phone, 2026-11-29): the keyboard put back not the sent text but the sent
    /// text without its last words, the one with the open suggestion. Every such leftover of the sent text empties the
    /// field; what is not part of the sent text stays.
    @Test func whatTheKeyboardPutsBackOfTheSentTextIsClearedTooAndOwnTypingStays() {
        let sent = "curre tly not usevale at all ie timemachine amd album not useable at all"
        let backs = [
            "curre tly not usevale at all ie timemachine amd album not useable at",
            "curre tly not usevale at all ie timemachine amd album not useable at ",
            "curre tly not usevale at all ie timemachine amd album not",
            "curre tly not usevale at all ie timemachine amd album not useable at All",
            "curre tly not usevale at all ie timemachine amd album not useable at all.",
            "curre tly not usevale at all ie timemachine amd album not useable at ball ",
            "curre tly not usev",
        ]
        for back in backs {
            #expect(ComposerSendRule.fieldAfterSend(current: back, sent: sent).isEmpty, "\(back)")
            #expect(ComposerSendRule.isSentTextBack(current: back, sent: sent), "\(back)")
        }
        let typed = [
            "a new question", "curre tly not usevale at all ie timemachine amd album not useable at all and more",
            "curre tly not usevale at all ie timemachine amd album not useable on all", "not useable at all",
        ]
        for own in typed {
            #expect(ComposerSendRule.fieldAfterSend(current: own, sent: sent) == own, "\(own)")
        }
        #expect(ComposerSendRule.fieldAfterSend(current: "anything", sent: "  ") == "anything", "nothing was sent as text")
        // A one-word message: another word tapped from the suggestions right after it is new typing, not the sent text.
        #expect(ComposerSendRule.fieldAfterSend(current: "Thanks", sent: "yes") == "Thanks")
        #expect(ComposerSendRule.fieldAfterSend(current: "Yes", sent: "yes") == "Yes")
    }

    /// The same leftovers coming back as one jump after the send are emptied within the window, not after it.
    @Test func aLeftoverOfTheSentTextComingBackLateIsEmptiedWithinTheWindow() {
        let sent = "stop publishing version in between"
        let at = Date(timeIntervalSince1970: 1_000)
        let echo = Self.delivered(sent, at: at)
        #expect(echo.field(old: "", new: "stop publishing version in", now: at.addingTimeInterval(1)).isEmpty)
        #expect(echo.field(old: "", new: "stop publishing version in betweeb", now: at.addingTimeInterval(2)).isEmpty)
        #expect(echo.field(old: "", new: "stop publishing version in", now: at.addingTimeInterval(10)) == "stop publishing version in")
    }

    /// A watch for `sent`, tapped and accepted at `at`.
    private static func delivered(_ sent: String, at: Date) -> SentTextEcho {
        var echo = SentTextEcho()
        echo.sent(sent, at: at)
        echo.delivered(at: at)
        return echo
    }

    /// The keyboard committed its suggestion after the send had finished and the sent text stayed in the field next to
    /// its bubble (owner's phone, 2026-11-24): within the window the sent text coming back is emptied, later it is kept.
    @Test func theSentTextComingBackLateIsEmptiedOnlyWithinTheWindow() {
        let sent = "stop publishing version in between"
        let at = Date(timeIntervalSince1970: 1_000)
        let echo = Self.delivered(sent, at: at)
        #expect(echo.field(old: "", new: sent, now: at.addingTimeInterval(1.5)).isEmpty)
        #expect(echo.field(old: "", new: sent + " ", now: at.addingTimeInterval(2)).isEmpty)
        #expect(echo.field(old: "", new: sent, now: at.addingTimeInterval(10)) == sent)
        #expect(echo.field(old: "", new: "something new", now: at.addingTimeInterval(1)) == "something new")
        #expect(SentTextEcho().field(old: "", new: sent, now: at) == sent)
    }

    /// The owner sends "yes please do that" and starts the next message with "y", "ye", "yes" within the window, or
    /// keeps typing while the send is still on its way: typed text is never the keyboard's echo (#328).
    @Test func typedTextThatStartsTheSentTextStays() {
        let sent = "yes please do that"
        let at = Date(timeIntervalSince1970: 1_000)
        var echo = SentTextEcho()
        echo.sent(sent, at: at)
        var field = ""
        for letter in "yes please" {
            let typed = field + String(letter)
            field = echo.field(old: field, new: typed, now: at.addingTimeInterval(1))
            #expect(field == typed, "typed while sending: \(typed)")
        }
        echo.delivered(at: at.addingTimeInterval(5))
        #expect(echo.field(old: "", new: "y", now: at.addingTimeInterval(6)) == "y")
        #expect(echo.field(old: "y", new: "ye", now: at.addingTimeInterval(6)) == "ye")
    }

    /// A slow send: the keyboard's echo that comes while the send is still on its way, later than the window after the
    /// tap, is emptied too; failing the send closes the watch, so the failed text put back is not taken for an echo.
    @Test func theEchoWhileSendingIsEmptiedAndAFailedSendClosesTheWatch() {
        let sent = "stop publishing version in between"
        let at = Date(timeIntervalSince1970: 1_000)
        var echo = SentTextEcho()
        echo.sent(sent, at: at)
        #expect(echo.field(old: "", new: sent, now: at.addingTimeInterval(20)).isEmpty)
        echo.failed()
        #expect(echo.field(old: "", new: sent, now: at.addingTimeInterval(21)) == sent)
    }

    /// A failed send (#328): its text goes back into an empty field; next to text typed meanwhile both stay, the failed
    /// text first.
    @Test func aFailedSendNeverOverwritesWhatWasTypedMeanwhile() {
        #expect(ComposerSendRule.textAfterFailedSend(current: "", failed: "message A") == "message A")
        #expect(ComposerSendRule.textAfterFailedSend(current: " \n", failed: "message A") == "message A")
        #expect(ComposerSendRule.textAfterFailedSend(current: "message B", failed: "message A") == "message A\nmessage B")
        #expect(ComposerSendRule.textAfterFailedSend(current: "message B", failed: "") == "message B", "only pictures failed")
    }

    @Test func elapsedLabelFormats() {
        #expect(ElapsedLabel.text(seconds: -3) == "0:00")
        #expect(ElapsedLabel.text(seconds: 7.9) == "0:07")
        #expect(ElapsedLabel.text(seconds: 723) == "12:03")
        #expect(ElapsedLabel.text(seconds: 3729) == "1:02:09")
    }

    @Test func theMeterLevelIsClampedAndMonotonic() {
        #expect(LevelHistory.level(rms: 4) == 1)
        let quiet = LevelHistory.level(rms: 0.01)
        let loud = LevelHistory.level(rms: 0.1)
        #expect(quiet > 0 && quiet < loud && loud < 1)
    }

    @Test func imagesAreDownscaledButNeverUpscaled() {
        #expect(ComposerImageSizing.fittedSize(width: 4000, height: 3000) == (2048, 1536))
        #expect(ComposerImageSizing.fittedSize(width: 3000, height: 4000) == (1536, 2048))
        #expect(ComposerImageSizing.fittedSize(width: 800, height: 600) == (800, 600))
        #expect(ComposerImageSizing.fittedSize(width: 2048, height: 100) == (2048, 100))
        #expect(ComposerImageSizing.fittedSize(width: 10000, height: 1) == (2048, 1))
        #expect(ComposerImageSizing.fittedSize(width: 0, height: 10) == (0, 0))
    }

    @Test func onlyPNGSourcesStayPNG() {
        #expect(ComposerImageSizing.keepsPNG(sourceTypeIdentifier: "public.png"))
        #expect(!ComposerImageSizing.keepsPNG(sourceTypeIdentifier: "public.heic"))
        #expect(!ComposerImageSizing.keepsPNG(sourceTypeIdentifier: nil))
        // A screenshot of 2,655 KB as PNG is sent as its 300 KB JPEG; a small flat drawing stays PNG.
        #expect(!ComposerImageSizing.pngIsSmaller(pngBytes: 2_654_540, jpegBytes: 300_000))
        #expect(ComposerImageSizing.pngIsSmaller(pngBytes: 40_000, jpegBytes: 90_000))
    }

    /// A picture or a file alone is enough to send; blank text is nothing.
    @Test func sendNeedsTextOrAnAttachment() {
        #expect(!ComposerSendRule.canSend(text: "  \n", attachmentCount: 0))
        #expect(ComposerSendRule.canSend(text: "hi", attachmentCount: 0))
        #expect(ComposerSendRule.canSend(text: "", attachmentCount: 1))
    }

    @Test func fileSizeLimitIsTwentyMegabytes() {
        #expect(ComposerFileRules.fits(byteCount: 20_000_000))
        #expect(!ComposerFileRules.fits(byteCount: 20_000_001))
        #expect(ComposerFileRules.tooLargeMessage(name: "a.pdf", byteCount: 25_300_000) == "a.pdf is 25.3 MB; the limit is 20 MB.")
    }

    @Test func fileMediaTypeFallsBackToBinary() {
        #expect(ComposerFileRules.mediaType(preferred: "application/pdf") == "application/pdf")
        #expect(ComposerFileRules.mediaType(preferred: nil) == "application/octet-stream")
        #expect(ComposerFileRules.mediaType(preferred: " ") == "application/octet-stream")
    }

    @Test func attachmentSlotsCountPicturesAndFiles() {
        #expect(ComposerFileRules.remainingSlots(images: 4, files: 3) == 3)
        #expect(ComposerFileRules.remainingSlots(images: 8, files: 5) == 0)
    }
}
