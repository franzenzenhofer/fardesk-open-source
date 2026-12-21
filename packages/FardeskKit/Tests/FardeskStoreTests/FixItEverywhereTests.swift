import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// #443 and #442: the owner is on the phone, so every failure surface and every card of a stuck chat offers Fix it, and no
/// way-out sentence sends the owner to the computer (owner, 2026-12-15).
struct FixItEverywhereTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func activity(_ json: String) throws -> Activity {
        try FardeskJSON.makeDecoder().decode(Activity.self, from: Data(json.utf8))
    }

    // MARK: Every failure surface

    @Test func everyFailureSurfaceOffersFixItWithAndWithoutARecord() {
        for surface in FailureSurface.allCases {
            for record in [nil, "f-0b7d2e94c1a85f36"] {
                let failure = FailureContext(
                    failureId: record, machineID: UUID(), machineName: "Studio", action: "start the chat", reason: "x", surface: surface, chatID: nil)
                for state in [nil, FailureReportState.sending, .reported(nil), .kept] {
                    let ways = FailureWays.ways(for: failure, report: state)
                    #expect(ways.contains(.fixIt), "\(surface) \(record ?? "no record") \(String(describing: state))")
                    #expect(ways.contains(.tryAgain), "\(surface): Try again stays next to Fix it")
                }
            }
        }
        #expect(FailureWay.fixIt.title == "Fix it" && FailureWay.fixIt.acts && !FailureWay.fixIt.isReport)
        #expect(!FailureWay.fixIt.symbol.contains("sparkle") && !FailureWay.fixIt.symbol.contains("wand"))
        #expect(!FailureWays.isDeadEnd([.fixIt]))
    }

    // MARK: Every card of a stuck chat

    private func cardFaces() throws -> [(String, CardFace)] {
        var faces: [(String, CardFace)] = []
        let reasons: [any Sendable] = ["permission", "question", "dialog", "terminal", "unknown", NSNull()]
        for reason in reasons {
            for replyMode in ["composer", "takeover"] {
                let session = try Fixtures.session("waitingPermission", overriding: ["waitingFor": reason, "replyMode": replyMode])
                let card = try #require(AttentionCard.resolve(session: session, feedShowsRequest: false))
                faces.append(("attention \(reason) \(replyMode)", CardFace.attention(card, session: session)))
            }
        }
        let stalled = try Fixtures.session("working", overriding: ["stalledSince": "2027-01-15T07:50:00.000Z"])
        faces.append(("stalled", CardFace.attention(try #require(AttentionCard.resolve(session: stalled, feedShowsRequest: false, now: now)), session: stalled)))
        for entry in try TerminalPermissionCase.all() {
            faces.append(("terminal \(entry.name)", CardFace.terminal(entry.shown, session: entry.session)))
        }
        for typable in ["", #","typable":true"#] {
            let json = #"{"kind":"question","id":"q","ts":"2027-01-15T08:00:00.000Z","requestId":"q1","text":"Tea?","options":["Tea","Coffee"],"state":"terminal"\#(typable)}"#
            let shown = try #require(TerminalRequestPresentation(try activity(json)))
            for replyMode in ["composer", "takeover"] {
                let session = try Fixtures.session("waitingPermission", overriding: ["waitingFor": "terminal", "replyMode": replyMode])
                faces.append(("terminal question \(typable) \(replyMode)", CardFace.terminal(shown, session: session)))
            }
        }
        for (kind, choice) in [("new_kind", "dismiss"), ("cold_resume_quota", "resume")] {
            let json = #"{"kind":"dialog","id":"d","ts":"2027-01-15T08:00:00.000Z","requestId":"r","dialogKind":"\#(kind)","choices":["\#(choice)"],"payload":{}}"#
            guard case .dialog(let dialog) = try activity(json) else { Issue.record("not a dialog"); continue }
            faces.append(("dialog \(kind)", CardFace.dialog(DialogPresentation(dialog, now: now))))
        }
        return faces
    }

    @Test func everyCardOfAStuckChatOffersFixIt() throws {
        let faces = try cardFaces()
        #expect(faces.count >= 30)
        for (name, face) in faces {
            #expect(face.buttons.contains { $0.kind == .fixIt }, "\(name) has no Fix it")
        }
        let loading = try Fixtures.session("waitingPermission", overriding: ["waitingFor": "permission"])
        #expect(AttentionCard.resolve(session: loading, feedShowsRequest: false) == .loadingRequest("Loading the approval..."))
    }

    // MARK: No way-out sentence at the computer (row 20.4)

    /// A plain state title or an outcome may name the computer; no sentence that says what to do does. Decision: the two
    /// state titles and the outcome of a typed key (the app's UI test reads it) stay.
    private static let statesThatMayNameTheComputer: Set<String> = [CardWords.waitingAtComputer, CardWords.needsYouAtComputer, CardWords.typedAtComputer]

    private static let storeSources: URL = {
        var root = URL(fileURLWithPath: #filePath)
        for _ in 0..<3 { root.deleteLastPathComponent() }
        return root.appendingPathComponent("Sources/FardeskStore")
    }()

    private func mentionsTheComputerAsAWayOut(_ text: String) -> Bool {
        let lower = text.lowercased()
        return ["at the computer", "at your computer", "at the desk", "at the mac", "on the computer itself"].contains { lower.contains($0) }
    }

    @Test func noCardNoteOrWayOutTextSendsTheOwnerToTheComputer() throws {
        var sentences: [String] = [
            CardWords.fixItAsksHere, CardWords.tapFixIt, CardWords.atComputerWhy, CardWords.planNotTypable, CardWords.permissionNotTypable,
            CardWords.questionNotTypable, CardWords.shownCut, CardWords.cannotTell, DialogPresentation.unknownKindText, FixItWords.askAgain,
        ]
        sentences += FailureWay.allCases.map(\.title)
        for (_, face) in try cardFaces() { sentences += face.notes + face.buttons.map(\.title) }
        for sentence in sentences where !Self.statesThatMayNameTheComputer.contains(sentence) {
            #expect(!mentionsTheComputerAsAWayOut(sentence), "way-out text: \(sentence)")
        }
        #expect(CardWords.fixItAsksHere == "Tap Fix it: Fardesk takes the chat over and asks you here.")
    }

    /// A new string that tells the owner to go to the computer cannot slip into the words of the cards: every literal with
    /// the phrase in these files is one of the allowed state words.
    @Test func theCardSourcesNameTheComputerOnlyInStatesAndComments() throws {
        let files = ["CardWords.swift", "CardFace.swift", "AttentionCard.swift", "TerminalRequestPresentation.swift", "DialogPresentation.swift", "FailureReport.swift"]
        for file in files {
            let text = try String(contentsOf: Self.storeSources.appendingPathComponent(file), encoding: .utf8)
            for line in text.components(separatedBy: "\n") {
                let code = line.trimmingCharacters(in: .whitespaces)
                guard !code.hasPrefix("//"), mentionsTheComputerAsAWayOut(code) else { continue }
                #expect(Self.statesThatMayNameTheComputer.contains { code.contains("\"\($0)\"") }, "\(file): \(code)")
            }
        }
    }
}
