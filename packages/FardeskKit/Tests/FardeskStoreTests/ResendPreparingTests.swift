import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// Resend says that it is preparing while the first file is still on its way from the computer (#462).
@MainActor
struct ResendPreparingTests {
    /// A computer that holds back every attachment until the test lets it go; a path with "gone" is not there.
    private struct SlowComputer {
        let server: LocalHTTPServer
        let gate = DispatchSemaphore(value: 0)

        init() async throws {
            let gate = gate
            server = try LocalHTTPServer(concurrent: true) { request in
                guard request.path.contains("attachment") else { return LocalHTTPResponse(body: Data("{}".utf8)) }
                _ = gate.wait(timeout: .now() + 3)
                if request.path.contains("gone") { return LocalHTTPResponse(status: "404 Not Found", body: Data("{}".utf8)) }
                return LocalHTTPResponse(contentType: "image/png", body: Data([1, 2, 3]))
            }
            try await server.start()
        }

        func release() { for _ in 0..<8 { gate.signal() } }
    }

    private func run(
        _ body: (AppModel, SessionRef, SlowComputer) async throws -> Void
    ) async throws {
        try await StoreSandbox.with { sandbox in
            let computer = try await SlowComputer()
            defer { computer.server.stop() }
            let url = try #require(URL(string: "http://127.0.0.1:\(computer.server.port)"))
            let endpoint = MachineEndpoint(name: "Studio", url: url)
            try sandbox.machinesFile.save(MachineList(endpoints: [endpoint]))
            try sandbox.keychainTokens.save("x", endpoint.id)
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            model.apply(try Fixtures.event("helloWithSessions"), from: endpoint.id)
            let ref = SessionRef(machineID: endpoint.id, sessionID: "sess_2c84be")
            try await body(model, ref, computer)
            model.stop()
        }
    }

    private func block(_ file: String) -> FeedBlock {
        .user(id: "act_slow", text: "again", files: [AttachedFile(kind: .image, path: "/x/\(file)")], sentAt: Date())
    }

    private func preparing(_ model: AppModel, _ ref: SessionRef) async throws {
        try await eventually("the preparing notice", timeout: .seconds(2), every: .milliseconds(5)) {
            model.notices[.session(ref)]?.text == ResendWords.preparing
        }
    }

    @Test func aSlowAttachmentShowsPreparingAndASecondTapSendsNothingMore() async throws {
        try await run { model, ref, computer in
            let row = block("hero.png")
            #expect(model.canResend(row, in: ref))
            let first = Task { await model.resend(row, in: ref) }
            try await preparing(model, ref)
            #expect(model.notices[.session(ref)]?.state == .running && model.isPreparingResend(row, in: ref))
            #expect(model.outbox.pending(for: ref).isEmpty, "no bubble before the file is here")
            let second = Task { await model.resend(row, in: ref) }
            try await Task.sleep(for: .milliseconds(50))
            computer.release()
            _ = await (first.value, second.value)
            #expect(model.outbox.pending(for: ref).count == 1, "one outgoing message")
            #expect(!model.isPreparingResend(row, in: ref))
            #expect(model.notices[.session(ref)]?.text != ResendWords.preparing)
            _ = await model.resend(row, in: ref)
            #expect(model.outbox.pending(for: ref).count == 2, "a deliberate resend afterwards works")
        }
    }

    @Test func aFileThatIsGoneEndsThePreparingWithTheMissingFileWords() async throws {
        try await run { model, ref, computer in
            let row = block("gone.png")
            let first = Task { await model.resend(row, in: ref) }
            try await preparing(model, ref)
            computer.release()
            _ = await first.value
            #expect(model.notices[.session(ref)]?.text == "Sent without 1 picture")
            #expect(!model.isPreparingResend(row, in: ref))
        }
    }

    @Test func aChatThatWentAwayEndsThePreparingAndSendsNothing() async throws {
        try await run { model, ref, computer in
            let row = block("hero.png")
            let first = Task { await model.resend(row, in: ref) }
            try await preparing(model, ref)
            model.removeMachine(id: ref.machineID)
            computer.release()
            #expect(await first.value == .failed)
            #expect(model.notices[.session(ref)] == nil && !model.isPreparingResend(row, in: ref))
        }
    }
}
