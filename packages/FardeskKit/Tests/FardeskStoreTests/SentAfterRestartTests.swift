import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #477: a message at one check stays watched after the app restarts. It is restored as it was, never sent by itself,
/// and ends as delivered, or as "Not sent" with Try again.
@MainActor
struct SentAfterRestartTests {
    private let picture = OutgoingAttachment(source: .data(Data([7, 7, 7])), mediaType: "image/png", filename: "picture-1.png")
    /// Longer ago than the time rule waits at most.
    private let longAgo = Date(timeIntervalSinceNow: -SentWatchdog.ceiling - 60)

    /// A computer with an empty chat list and an empty chat; `status` answers what became of a message.
    private static func computer(watches: Bool, status: String? = nil, rows: String = "[]") throws -> LateAnswerServer {
        var machine = try JSONSerialization.jsonObject(with: Fixtures.data("Machine", "macosWithClaude")) as? [String: Any] ?? [:]
        if watches { machine["features"] = ["queued-watch"] }
        let info = try JSONSerialization.data(withJSONObject: machine)
        return try LateAnswerServer { request in
            if request.path.hasPrefix("/v1/machine") { return LateAnswerServer.json(info) }
            if request.path == "/v1/sessions" || request.path.hasPrefix("/v1/sessions?") { return LateAnswerServer.json("[]") }
            if request.path.contains("/activity") { return LateAnswerServer.json(#"{"items":\#(rows),"nextBefore":null}"#) }
            if request.path.contains("/messages/"), let status { return LateAnswerServer.json(status) }
            return LateAnswerServer.json(#"{"error":{"code":"not_found","message":"no"}}"#, status: "404 Not Found")
        }
    }

    /// The app had the computer's `queued` answer for a message and was then killed; `body` gets the next start.
    private func restarted(
        _ server: LateAnswerServer, tookIt: Date, _ body: (AppModel, SessionRef, StoreSandbox) async throws -> Void
    ) async throws {
        defer { server.stop() }
        try await server.start()
        try await StoreSandbox.with { sandbox in
            let endpoint = try sandbox.addBox(port: server.port, name: "Studio")
            let ref = SessionRef(machineID: endpoint.id, sessionID: "s1")
            let first = AppModel(configuration: sandbox.configuration())
            await first.start()
            first.stop()
            let message = OutgoingMessage(text: "please do the other thing", attachments: [picture])
            let id = first.outbox.add(message, to: ref, kind: .reply, at: tookIt)
            first.outbox.set(id, .sent, at: tookIt)
            first.outboxKeeper.writer.flush()

            let next = AppModel(configuration: sandbox.configuration())
            await next.start()
            defer { next.stop() }
            // This server has no live stream; a read brings what a computer says about itself.
            await next.refresh(machine: endpoint.id)
            try await body(next, ref, sandbox)
        }
    }

    private func posts(_ server: LateAnswerServer) -> Int {
        server.requests.filter { $0.method == "POST" && $0.path.hasPrefix("/v1/sessions") }.count
    }

    private func state(_ model: AppModel, _ ref: SessionRef) -> PendingMessage.State? { model.outbox.pending(for: ref).first?.state }

    @Test func aMessageAtOneCheckComesBackAsItWasWithItsPictureAndIsNotSentAgain() async throws {
        let server = try Self.computer(watches: true, status: #"{"ok":true,"state":"queued"}"#)
        try await restarted(server, tookIt: longAgo) { model, ref, _ in
            let message = try #require(model.outbox.pending(for: ref).first, "the message came back")
            #expect(message.state == .sent && message.computerTookItAt != nil)
            #expect(try message.message.attachments.first?.bytes() == Data([7, 7, 7]))
            #expect(posts(server) == 0, "nothing was sent")
        }
    }

    @Test func aDeliveredAnswerAfterARestartEndsItAndTheFileForgetsIt() async throws {
        let server = try Self.computer(watches: true, status: #"{"ok":true,"state":"delivered"}"#)
        try await restarted(server, tookIt: longAgo) { model, ref, sandbox in
            let delivered = try await waitUntil { await MainActor.run { self.state(model, ref) == .delivered } }
            #expect(delivered, "the computer was asked before the time rule: \(String(describing: state(model, ref)))")
            model.outboxKeeper.writer.flush()
            let data = try #require(try sandbox.outbox.readIndex())
            #expect(!String(decoding: data, as: UTF8.self).contains("please do the other thing"))
            #expect(posts(server) == 0)
        }
    }

    @Test func aLostAnswerAfterARestartIsNotSentWithTryAgainAndKeepsThePicture() async throws {
        let server = try Self.computer(watches: true, status: #"{"ok":true,"state":"lost","reason":"the chat did not read it"}"#)
        try await restarted(server, tookIt: Date()) { model, ref, _ in
            let lost = try await waitUntil { await MainActor.run { self.state(model, ref) == .failed("the chat did not read it") } }
            #expect(lost, "\(String(describing: state(model, ref)))")
            #expect(model.outbox.pending(for: ref).first?.message.attachments.count == 1)
            #expect(posts(server) == 0, "it is not sent again by itself")
        }
    }

    @Test func aComputerThatDoesNotWatchIsJudgedByTimeAfterTheChatWasRead() async throws {
        let server = try Self.computer(watches: false)
        try await restarted(server, tookIt: longAgo) { model, ref, _ in
            let failed = try await waitUntil { await MainActor.run { self.state(model, ref) == .failed(SentWatchdog.reason) } }
            #expect(failed, "\(String(describing: state(model, ref)))")
            #expect(server.requests.contains { $0.path.contains("/activity") }, "the chat was read first")
            #expect(posts(server) == 0)
        }
    }

    @Test func aMessageTheChatShowsMeanwhileLeavesInsteadOfFailing() async throws {
        let ts = Date.ISO8601FormatStyle(includingFractionalSeconds: true).format(longAgo.addingTimeInterval(5))
        let row = #"[{"kind":"user","id":"u1","ts":"\#(ts)","text":"please do the other thing"}]"#
        let server = try Self.computer(watches: false, rows: row)
        try await restarted(server, tookIt: longAgo) { model, ref, _ in
            let gone = try await waitUntil { await MainActor.run { model.outbox.pending(for: ref).isEmpty } }
            #expect(gone, "\(String(describing: state(model, ref)))")
        }
    }

    /// An outbox file of the build before this one loads, and that build reads this one: the watched messages are under
    /// a key of their own, the old list holds only the states it knows.
    @Test func theOutboxIndexReadsBothWaysAcrossBuilds() throws {
        let old = #"""
        {"messages":[{"id":"00000000-0000-0000-0000-000000000001","machineID":"00000000-0000-0000-0000-000000000002",
        "sessionID":"s1","kind":"reply","createdAt":"2026-12-01T10:00:00.000Z","knownRows":[],"text":"old words","files":[],
        "filesKept":true,"clientMessageId":"c1","state":{"waiting":{}},"notSentOnAnswer":false,"coordinatorAsked":false,
        "attempts":1}]}
        """#
        let index = try FardeskJSON.makeDecoder().decode(OutboxIndex.self, from: Data(old.utf8))
        #expect(index.records.map(\.text) == ["old words"])

        var outbox = Outbox()
        let ref = SessionRef(machineID: UUID(), sessionID: "s1")
        let sent = outbox.add(OutgoingMessage(text: "one check"), to: ref, kind: .reply, at: Date(timeIntervalSince1970: 1_800_000_000))
        outbox.set(sent, .sent, at: Date(timeIntervalSince1970: 1_800_000_000))
        let (now, _) = OutboxKeeper.index(of: outbox.messages, limit: OutboxKeeper.byteLimit, onDisk: [:])
        let written = try FardeskJSON.makeEncoder().encode(now)
        struct OldIndex: Decodable { let messages: [OutboxRecord] }
        #expect(try FardeskJSON.makeDecoder().decode(OldIndex.self, from: written).messages.isEmpty)
        #expect(try FardeskJSON.makeDecoder().decode(OutboxIndex.self, from: written) == now)
        #expect(String(decoding: written, as: UTF8.self).contains("one check"))
    }
}
