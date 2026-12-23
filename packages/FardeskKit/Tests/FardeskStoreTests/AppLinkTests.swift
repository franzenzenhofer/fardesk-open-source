import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The two links the app answers: pairing, and a chat the Coordinator names in an answer.
@MainActor
struct AppLinkTests {
    private func link(_ text: String) throws -> AppLink? { AppLink(try #require(URL(string: text))) }

    @Test func aPairingLinkAndAChatLinkAreReadAndEverythingElseIsNot() throws {
        #expect(try link("fardesk://pair?d=abc") == .pair)
        #expect(try link("fardesk://chat/Studio/s1") == .chat(computer: "Studio", sessionID: "s1"))
        for other in ["https://chat/Studio/s1", "fardesk://chat/Studio", "fardesk://chat/Studio/s1/more", "fardesk://else/a/b", "fardesk://"] {
            #expect(try link(other) == nil, "\(other)")
        }
    }

    @Test("Names with spaces, slashes and other scripts arrive as the daemon wrote them (encodeURIComponent)")
    func everyNameSurvives() throws {
        #expect(try link("fardesk://chat/Build%20server/s1") == .chat(computer: "Build server", sessionID: "s1"))
        #expect(try link("fardesk://chat/A%2FB/s1") == .chat(computer: "A/B", sessionID: "s1"))
        #expect(try link("fardesk://chat/B%C3%BCro/s1") == .chat(computer: "B\u{00FC}ro", sessionID: "s1"))
    }

    @Test("Every chat the demo's Coordinator names can be opened; a computer that is not in the list cannot")
    func theChatsOfAnAnswerOpen() async throws {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20)))
        defer { model.endDemo() }
        await model.start()
        let coordinator = try #require(model.coordinatorRef)
        await model.openSession(coordinator)
        let answers = model.feeds.feed(for: coordinator).activities.map { row in
            if case .assistant(let answer) = row { answer.text } else { "" }
        }.joined(separator: "\n")
        let links = answers.matches(of: #/\((fardesk:\/\/chat\/[^)]+)\)/#).compactMap { URL(string: String($0.output.1)) }
        #expect(links.count == 4)
        for link in links {
            let chat = try #require(model.chat(linkedBy: link))
            #expect(model.sessionOrBrowsed(chat) != nil, "\(link)")
        }
        #expect(model.chat(linkedBy: try #require(URL(string: "fardesk://chat/Elsewhere/s1"))) == nil)
        #expect(model.chat(linkedBy: try #require(URL(string: "fardesk://pair?d=abc"))) == nil)
    }
}
