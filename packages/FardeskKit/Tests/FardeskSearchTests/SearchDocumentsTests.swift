import FardeskFixtures
import FardeskModels
import FardeskSearch
import FardeskStore
import Foundation
import Testing

@Suite("What the search covers: everything on the phone, nothing fetched")
struct SearchDocumentsTests {
    private func session(_ id: String, _ status: String, cwd: String = "/Users/someone/dev/app", name: String? = nil) throws -> SessionSummary {
        var fields: [String: any Sendable] = ["id": id, "status": status, "cwd": cwd, "title": "Title \(id)", "summary": "Summary \(id)"]
        if let name { fields["label"] = ["name": name, "color": NSNull(), "pinned": false] as [String: any Sendable] }
        return try Fixtures.session("working", overriding: fields)
    }

    private func machine(_ name: String, _ sessions: [SessionSummary]) throws -> MachineState {
        var machine = MachineState(endpoint: Fixtures.endpoint(name))
        machine.apply(.hello(machine: try Fixtures.machine(), sessions: sessions))
        return machine
    }

    @Test("A chat becomes one document with each field, its state and its time")
    func oneChat() throws {
        let chat = try session("a", "waiting", name: "My name")
        let id = UUID()
        let document = SearchDocument(session: chat, machineID: id, computer: "Studio")
        #expect(document.chat == SessionRef(machineID: id, sessionID: "a"))
        #expect(document.fields[.name] == "My name")
        #expect(document.fields[.title] == "Title a")
        #expect(document.fields[.folder] == "~/dev/app", "the folder as the app shows it, without the home path")
        #expect(document.fields[.summary] == "Summary a")
        #expect(document.fields[.computer] == "Studio")
        #expect(document.state == .needsYou)
        #expect(document.time == chat.updatedAt)
        #expect(SearchDocument(session: try session("b", "idle"), machineID: id, computer: "Studio").fields[.name] == "")
    }

    @Test("Every state maps to its place in the sections")
    func states() {
        #expect(SearchState(.needsYou) == .needsYou)
        #expect(SearchState(.working) == .working && SearchState(.background) == .working)
        #expect(SearchState(.yourTurn) == .yourTurn)
        #expect(SearchState(.stopped) == .stopped && !SearchState.stopped.isLive && SearchState.working.isLive)
    }

    @Test("Listed chats of every computer, also stopped ones the list leaves out, and the Older chats that were read")
    func everythingOnThePhone() throws {
        let stopped = try (0..<12).map { try session("stopped\($0)", "ended") }
        let studio = try machine("Studio", stopped + [try session("live", "working")])
        let laptop = try machine("Laptop", [try session("other", "idle")])
        #expect(studio.cutSessions.count == 3)
        let older = try session("older", "ended")
        let stale = try session("live", "ended")
        let browsed = [
            SessionRef(machineID: studio.id, sessionID: "older"): older,
            SessionRef(machineID: studio.id, sessionID: "live"): stale,
            SessionRef(machineID: UUID(), sessionID: "forgotten"): older,
        ]
        let documents = SearchDocuments.on(machines: [studio, laptop], browsed: browsed)
        #expect(documents.count == 12 + 1 + 1 + 1, "all stopped, live, other, older; the forgotten computer's chat is not")
        let live = try #require(documents.first { $0.chat.sessionID == "live" })
        #expect(live.state == .working, "the computer's own copy wins over an older read")
        #expect(documents.first { $0.chat.sessionID == "other" }?.fields[.computer] == "Laptop")
    }

    @Test("The coordinator's own chats are never searched")
    func noCoordinator() throws {
        let coordinator = try session("coord", "idle", cwd: "/Users/someone/.local/state/fardesk/coordinator")
        let studio = try machine("Studio", [coordinator, try session("a", "idle")])
        let browsed = [SessionRef(machineID: studio.id, sessionID: "coord-old"): coordinator]
        #expect(SearchDocuments.on(machines: [studio], browsed: browsed).map(\.chat.sessionID) == ["a"])
    }
}
