import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// The emoji picture of a chat and the choice of what a chat shows (owner, 2026-11-24: emojis are the default).
struct EmojiPictureTests {
    private let ids = (0..<400).map { "00000000-0000-4000-8000-\(String(format: "%012d", $0))" }

    @Test func theSameChatAlwaysShowsTheSamePicture() {
        let first = EmojiPicture(sessionID: "11111111-1111-4111-8111-111111111111")
        #expect(first == EmojiPicture(sessionID: "11111111-1111-4111-8111-111111111111"))
        // Fixed mapping from id to pair (the pairs themselves changed once, on the owner's word, 2026-11-24).
        let pair = EmojiPicture.pairs[Int(StableBitsProbe.firstPick(of: "11111111-1111-4111-8111-111111111111", among: EmojiPicture.pairs.count))]
        #expect(first.emoji == pair.emoji && first.companion == pair.companion)
    }

    @Test func manyChatsUseEveryColourAndMostEmojis() {
        let pictures = ids.map { EmojiPicture(sessionID: $0) }
        #expect(Set(pictures.map(\.backgroundHex)).count == EmojiPicture.backgrounds.count)
        #expect(Set(pictures.map { "\($0.emoji)\($0.companion)" }).count > EmojiPicture.pairs.count * 3 / 4)
        #expect(pictures.allSatisfy { picture in EmojiPicture.pairs.contains { $0.emoji == picture.emoji && $0.companion == picture.companion } }, "never a random mix")
        let distinct = Set(pictures.map { "\($0.emoji)\($0.companion)\($0.backgroundHex)" }).count
        // Pairs x colours give a few hundred pictures (52 x the backgrounds); 400 random chats then show about 280
        // different ones (birthday maths), so more than half different means the spread is right.
        let possible = EmojiPicture.pairs.count * EmojiPicture.backgrounds.count
        #expect(possible >= 500)
        #expect(distinct > ids.count / 2, "two chats rarely look the same")
    }

    @Test func everyPictureIsALittleTiltedWithinTheLimit() {
        let tilts = ids.map { EmojiPicture(sessionID: $0).tiltDegrees }
        #expect(tilts.allSatisfy { abs($0) <= EmojiPicture.maxTiltDegrees })
        #expect(tilts.contains { $0 < -6 } && tilts.contains { $0 > 6 }, "tilts go both ways")
        #expect(Set(tilts).count > 10)
    }

    @Test func everyEmojiIsOneGlyphAndNoneIsListedTwice() {
        for list in [EmojiPicture.pairs.map(\.emoji), EmojiPicture.pairs.map(\.companion)] {
            #expect(list.allSatisfy { $0.count == 1 })
            #expect(Set(list).count == list.count)
        }
        #expect(Set(EmojiPicture.backgrounds).count == EmojiPicture.backgrounds.count)
    }

    @Test func theCoordinatorsWordGamePairIsDrawnInEitherStyleButNeverOverTheUsersOwnPicture() throws {
        let pair: [String: any Sendable] = ["main": "🦈", "companion": "🐕"]
        let withPair: [String: any Sendable] = ["name": NSNull(), "color": NSNull(), "pinned": false, "emoji": pair]
        let ownAndPair: [String: any Sendable] = ["name": NSNull(), "color": NSNull(), "pinned": false, "image": "fedcba9876543210", "emoji": pair]
        let chat = try Fixtures.session("working", overriding: ["label": withPair])
        let drawn = EmojiPicture(sessionID: chat.id, chosen: (main: "🦈", companion: "🐕"))
        #expect(ChatPictureChoice(session: chat, style: .emoji) == .emoji(drawn))
        #expect(ChatPictureChoice(session: chat, style: .abstract) == .emoji(drawn))
        #expect(drawn.emoji == "🦈" && drawn.companion == "🐕")
        let plain = EmojiPicture(sessionID: chat.id)
        #expect(drawn.backgroundHex == plain.backgroundHex && drawn.tiltDegrees == plain.tiltDegrees, "same look, only the pair differs")
        let own = try Fixtures.session("working", overriding: ["label": ownAndPair])
        #expect(ChatPictureChoice(session: own, style: .emoji) == .own(hash: "fedcba9876543210"))
    }

    @Test func chatsOfOneFamilyShareTheBigEmojiAndTheColourButCanBeToldApart() {
        let family = "5e1f0c9a3b7d2e48"
        let pictures = ids.prefix(12).map { EmojiPicture(sessionID: $0, family: family) }
        let look = EmojiPicture.familyLook(family)
        #expect(pictures.allSatisfy { $0.emoji == look.emoji }, "one big emoji per family")
        #expect(pictures.allSatisfy { picture in EmojiPicture.shadeSteps.contains { EmojiPicture.shade(look.backgroundHex, step: $0) == picture.backgroundHex } }, "steps of one colour")
        #expect(Set(pictures.map(\.backgroundHex)).count > 1, "a lighter or deeper step per chat")
        #expect(Set(pictures.map(\.companion)).count > 6, "each chat its own companion")
        #expect(pictures.allSatisfy { $0.companion != $0.emoji })
        #expect(Set(pictures.map { "\($0.companion)\($0.backgroundHex)\($0.tiltDegrees)" }).count == pictures.count, "told apart")
        #expect(EmojiPicture(sessionID: ids[0], family: family) == pictures[0], "the same chat always looks the same")
        let other = (0..<40).map { EmojiPicture.familyLook(String(format: "%016x", $0)) }
        #expect(Set(other.map { "\($0.emoji)\($0.backgroundHex)" }).count > 30, "families look different from each other")
    }

    @Test func aChatWithoutAFamilyLooksAsBefore() {
        #expect(EmojiPicture(sessionID: ids[3], family: nil) == EmojiPicture(sessionID: ids[3]))
    }

    @Test func theFamilyComesFromTheDaemonAndNeverCoversThePairOrPictureChosenForTheChat() throws {
        let pair: [String: any Sendable] = ["main": "🦈", "companion": "🐕"]
        let none: [String: any Sendable] = ["name": NSNull(), "color": NSNull(), "pinned": false]
        let withPair: [String: any Sendable] = ["name": NSNull(), "color": NSNull(), "pinned": false, "emoji": pair]
        let own: [String: any Sendable] = ["name": NSNull(), "color": "#1A2B3C", "pinned": false, "image": "fedcba9876543210"]
        let family = "5e1f0c9a3b7d2e48"
        let plain = try Fixtures.session("working", overriding: ["label": none, "family": family])
        #expect(ChatPictureChoice(session: plain, style: .emoji) == .emoji(EmojiPicture(sessionID: plain.id, family: family)))
        let chosen = try Fixtures.session("working", overriding: ["label": withPair, "family": family])
        guard case .emoji(let drawn) = ChatPictureChoice(session: chosen, style: .emoji) else {
            Issue.record("expected the pair")
            return
        }
        #expect(drawn.emoji == "🦈" && drawn.companion == "🐕", "the chosen pair stays")
        let mine = try Fixtures.session("working", overriding: ["label": own, "family": family])
        #expect(ChatPictureChoice(session: mine, style: .emoji) == .own(hash: "fedcba9876543210"))
        #expect(mine.label.color?.hex == "#1A2B3C", "the user's own colour stays")
    }

    @Test func aChatShowsItsOwnPictureElseTheChosenDefault() throws {
        let generated: [String: any Sendable] = ["name": NSNull(), "color": NSNull(), "pinned": false, "image": "0123456789abcdef", "imageSource": "auto"]
        let own: [String: any Sendable] = ["name": NSNull(), "color": NSNull(), "pinned": false, "image": "fedcba9876543210"]
        let none: [String: any Sendable] = ["name": NSNull(), "color": NSNull(), "pinned": false]
        let withGenerated = try Fixtures.session("working", overriding: ["label": generated])
        let withOwn = try Fixtures.session("working", overriding: ["label": own])
        let withNone = try Fixtures.session("working", overriding: ["label": none])

        #expect(ChatPictureChoice(session: withOwn, style: .emoji) == .own(hash: "fedcba9876543210"))
        #expect(ChatPictureChoice(session: withOwn, style: .abstract) == .own(hash: "fedcba9876543210"))
        #expect(ChatPictureChoice(session: withGenerated, style: .emoji) == .emoji(EmojiPicture(sessionID: withGenerated.id)))
        #expect(ChatPictureChoice(session: withGenerated, style: .abstract) == .abstract(hash: "0123456789abcdef"))
        #expect(ChatPictureChoice(session: withNone, style: .emoji) == .emoji(EmojiPicture(sessionID: withNone.id)), "also on a machine that draws no picture")
        #expect(ChatPictureChoice(session: withNone, style: .abstract) == .agent)
        #expect(DefaultPictureStyle.defaultValue == .emoji)
    }

    /// #319: a pair the owner asked the Coordinator for replaces the photo on the real daemon, so the app shows the pair.
    @Test func aRequestedPairReplacesThePhotoOnTheDaemon() async throws {
        try await TestDaemon.with { daemon in
            let api = daemon.api()
            let id = SeedSession.endedSessionID
            let photo = Data([0xFF, 0xD8, 0xFF, 0xE0] + Array("jpeg picture bytes".utf8))
            let photoHash = try await api.setImage(sessionID: id, data: photo, mediaType: "image/jpeg").image
            let pair = SessionLabel.EmojiPair(main: "🐘", companion: "👖")
            try await api.label(sessionID: id, LabelRequest(name: nil, color: nil, pinned: nil, emoji: .some(pair), by: .autoOnRequest))
            let chat = try #require(try await api.sessions().first { $0.id == id })
            // One picture choice: the photo is gone from the label (a daemon that draws pictures names its own, marked auto).
            #expect(chat.label.image != photoHash)
            #expect(chat.label.image == nil || chat.label.imageSource == .auto)
            let drawn = EmojiPicture(sessionID: chat.id, family: chat.family, chosen: (main: "🐘", companion: "👖"))
            #expect(ChatPictureChoice(session: chat, style: .emoji) == .emoji(drawn))
            #expect(ChatPictureChoice(session: chat, style: .abstract) == .emoji(drawn))
        }
    }
}

/// Reads the first choice the same way `EmojiPicture` does, so the test above pins the mapping from id to emoji.
enum StableBitsProbe {
    static func firstPick(of text: String, among count: Int) -> UInt64 {
        var bits = StableBits(text: text)
        return UInt64(bits.pick(Array(0..<count)))
    }
}
