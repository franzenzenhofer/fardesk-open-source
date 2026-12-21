import FardeskDemo
import FardeskFixtures
import FardeskModels
import Foundation
import Testing

@testable import FardeskStore

/// #241: Resend in the long-press menu of an own bubble sends its words and files again as a new message, on the path
/// the chat's composer takes.
@MainActor
struct ResendTests {
    private enum Missing: Error { case session }

    /// The demo with its actions allowed (as in the flow tour), and a chat whose composer is on.
    private func demo(actions: Bool = true) async throws -> (AppModel, SessionRef) {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20)))
        model.demoActionsAllowed = actions
        await model.start()
        for machine in model.state.machines {
            if let found = machine.sessions.first(where: { $0.cwd.hasSuffix("invoice-parser") }) {
                return (model, SessionRef(machineID: machine.id, sessionID: found.id))
            }
        }
        model.endDemo()
        throw Missing.session
    }

    /// The one picture the demo machines can load; every other path is gone.
    private static let stored = AttachedFile(kind: .image, path: "/demo/attachments/hero.png")
    private static let gone = AttachedFile(kind: .image, path: "/demo/attachments/gone.png")

    private static func own(_ text: String, _ files: [AttachedFile] = []) -> FeedBlock {
        .user(id: "act_resend", text: text, files: files, sentAt: Date(timeIntervalSince1970: 1_800_000_000))
    }

    @Test func resendAddsOneReplyWithTheSameWordsAndPicture() async throws {
        let (model, ref) = try await demo()
        defer { model.endDemo() }
        let block = Self.own("look at this again", [Self.stored])
        #expect(model.canResend(block, in: ref))
        let before = model.outbox.pending(for: ref).count
        let result = await model.resend(block, in: ref)
        #expect(result == .sent)
        let added = model.outbox.pending(for: ref)
        #expect(added.count == before + 1, "one new message, nothing else")
        let message = try #require(added.last)
        #expect(message.kind == .reply && message.message.text == "look at this again")
        let picture = try #require(message.message.attachments.first)
        #expect(message.message.attachments.count == 1)
        #expect(picture.filename == "hero.png" && picture.mediaType == "image/png")
        let original = try await model.attachmentData(in: ref, path: Self.stored.path)
        #expect(try picture.bytes() == original, "the same bytes the computer stored")
        #expect(model.notices[.session(ref)] == nil, "nothing was left out: nothing to say")
    }

    @Test func aFileThatIsGoneIsLeftOutAndTheChatSaysSo() async throws {
        let (model, ref) = try await demo()
        defer { model.endDemo() }
        _ = await model.resend(Self.own("two pictures", [Self.stored, Self.gone]), in: ref)
        let message = try #require(model.outbox.pending(for: ref).last)
        #expect(message.message.text == "two pictures" && message.message.attachments.map(\.filename) == ["hero.png"])
        #expect(model.notices[.session(ref)]?.text == "Sent without 1 picture")
        #expect(model.notices[.session(ref)]?.repair == .message(ref, message.id), "Fix it is scoped to the sent message, not the text")
    }

    @Test func aMessageOfFilesThatAreAllGoneIsNotSent() async throws {
        let (model, ref) = try await demo()
        defer { model.endDemo() }
        let before = model.outbox.pending(for: ref).count
        let result = await model.resend(Self.own(OutgoingMessage.attachmentsOnlyText, [Self.gone]), in: ref)
        #expect(result == .failed && model.outbox.pending(for: ref).count == before, "an empty message is never sent")
        #expect(model.notices[.session(ref)]?.text == "Not sent: the picture could not be loaded")
        #expect(model.notices[.session(ref)]?.repair == .chat(ref), "nothing was sent, so the chat is repaired")
    }

    @Test func clearAndCompactRowsAndAnswersOfferNoResend() async throws {
        let (model, ref) = try await demo()
        defer { model.endDemo() }
        let before = model.outbox.pending(for: ref).count
        for text in ["/clear", " /compact ", "/compact keep the plan"] {
            #expect(!model.canResend(Self.own(text), in: ref), "\(text) is not offered")
            #expect(await model.resend(Self.own(text), in: ref) == .failed)
        }
        #expect(!model.canResend(.assistant(id: "act_answer", text: "Done."), in: ref), "an answer is not offered")
        #expect(model.outbox.pending(for: ref).count == before, "nothing was sent, nothing was cleared")
    }

    @Test func theCoordinatorWithoutAChatIsAskedWithTheMessage() async throws {
        let (model, ref) = try await demo()
        defer { model.endDemo() }
        let coordinator = SessionRef.pendingCoordinator(on: ref.machineID)
        #expect(await model.resend(Self.own("which chats need me?"), in: coordinator) == .sent)
        let message = try #require(model.outbox.pending(for: coordinator).last)
        #expect(message.kind == .coordinator && message.message.text == "which chats need me?")
    }

    @Test func aChatInItsTerminalOffersNoResend() async throws {
        let (model, ref) = try await demo()
        defer { model.endDemo() }
        let terminal = model.state.machines.flatMap { machine in
            machine.sessions.map { (machine.id, $0) }
        }.first { _, session in
            if case .takeover = ComposerMode(session: session) { true } else { false }
        }
        let (machineID, session) = try #require(terminal, "the demo has a chat that runs in its terminal")
        let ref2 = SessionRef(machineID: machineID, sessionID: session.id)
        #expect(!model.canResend(Self.own("hello"), in: ref2), "where the composer is off, Resend is off")
        #expect(await model.resend(Self.own("hello"), in: ref2) == .failed)
        #expect(model.outbox.pending(for: ref2).isEmpty)
        #expect(model.canResend(Self.own("hello"), in: ref), "a chat with its composer offers it")
    }

    @Test func theDemoShowsResendGreyedAndSendsNothing() async throws {
        let (model, ref) = try await demo(actions: false)
        defer { model.endDemo() }
        #expect(model.canResend(Self.own("hello"), in: ref), "shown, greyed by the view (AppFeature.composer)")
        #expect(!model.isAvailable(.composer))
        let before = model.outbox.pending(for: ref).count
        #expect(await model.resend(Self.own("hello"), in: ref) == .failed)
        #expect(model.outbox.pending(for: ref).count == before)
    }

    @Test func theMediaTypeComesFromTheStoredName() {
        let types = ["a.png", "a.JPG", "a.jpeg", "a.heic", "a.m4a", "a.wav", "notes.txt"].map {
            AppModel.mediaType(of: AttachedFile(kind: .file, path: "/x/\($0)"))
        }
        #expect(types == ["image/png", "image/jpeg", "image/jpeg", "image/heic", "audio/m4a", "audio/wav", ComposerFileRules.fallbackMediaType])
    }
}
