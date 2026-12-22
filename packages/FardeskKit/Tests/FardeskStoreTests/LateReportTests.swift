import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #481: a report that is on its way when the owner logs out writes nothing into the next login, sends nothing after
/// it, and does not keep the next login from reporting.
@MainActor
struct LateReportTests {
    nonisolated private static let accepted = LateAnswerServer.json(#"{"ok":true,"sessionId":"helper-1"}"#)
    nonisolated private static let refused = LateAnswerServer.json(#"{"error":{"code":"internal","message":"no"}}"#, status: "500 Internal Server Error")

    /// The calls a report makes: to the Coordinator, to a new helper chat, and the helper's name.
    nonisolated private static func isReportCall(_ request: LocalHTTPRequest) -> Bool {
        request.method == "POST" && (request.path == "/v1/coordinator" || request.path.hasPrefix("/v1/sessions/"))
    }

    private static func failure(_ id: String, on endpoint: MachineEndpoint, _ model: AppModel) -> FailureContext {
        model.failureContext(
            failureId: id, machineID: endpoint.id, action: "start the chat", surface: .alert, chat: nil, reason: "it did not",
            retry: {})
    }

    /// A model with "Studio" online, so a report has somewhere to go.
    private static func withStudio(
        _ body: (AppModel, MachineEndpoint, LateAnswerServer, StoreSandbox) async throws -> Void
    ) async throws {
        let server = try LateAnswerServer.machine(sessions: Data("[]".utf8)) { isReportCall($0) ? accepted : nil }
        try await server.inSandbox { sandbox, endpoint in
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            defer { model.stop() }
            try await answerOnline(model, endpoint)
            try await body(model, endpoint, server, sandbox)
        }
    }

    /// The computer is online and stays so: this server has no live stream, whose failures would call it offline.
    private static func answerOnline(_ model: AppModel, _ endpoint: MachineEndpoint) async throws {
        model.closeConnections()
        await model.refresh(machine: endpoint.id)
        #expect(try model.state.machine(id: endpoint.id).isOnline)
    }

    private func logOutAndPairAgain(_ model: AppModel, _ endpoint: MachineEndpoint, _ sandbox: StoreSandbox) async throws {
        model.wipeEverything(reason: nil)
        var list = MachineList()
        list.add(endpoint)
        try sandbox.machinesFile.save(list)
        try sandbox.keychainTokens.save("token", endpoint.id)
        await model.start()
        try await Self.answerOnline(model, endpoint)
    }

    private static func reportCalls(_ server: LateAnswerServer) -> Int { server.requests.filter(isReportCall).count }

    @Test(arguments: [true, false])
    func aReportAnsweredAfterALogoutLeavesNothingInTheNewLogin(succeeds: Bool) async throws {
        try await Self.withStudio { model, endpoint, server, sandbox in
            server.hold(Self.isReportCall, answering: succeeds ? Self.accepted : Self.refused)
            let report = Task { await model.reportFailure(Self.failure("f-old", on: endpoint, model)) }
            #expect(try await server.waitUntilHeld(), "the report reached the computer")
            try await logOutAndPairAgain(model, endpoint, sandbox)
            server.release()
            _ = await report.value

            #expect(model.failureReports == FailureReports(), "nothing of the old report in memory")
            #expect(sandbox.cache.loadFailureReports() == FailureReports(), "nor on disk")
            #expect(model.notices[.list] == nil, "no line with the old report's chat")
            #expect(Self.reportCalls(server) == 1, "and no further attempt")

            let fresh = await model.reportFailure(Self.failure("f-new", on: endpoint, model))
            guard case .reported? = fresh else {
                Issue.record("a new report still works: \(String(describing: fresh))")
                return
            }
        }
    }

    @Test func keptReportsOfTheOldLoginStopAtALogoutAndDoNotBlockTheNewOne() async throws {
        try await Self.withStudio { model, endpoint, server, sandbox in
            for id in ["f-one", "f-two"] { model.failureReports.keep(Self.failure(id, on: endpoint, model), tappedAt: Date()) }
            server.hold(Self.isReportCall, answering: Self.refused)
            let run = try #require(model.sendKeptReports())
            #expect(try await server.waitUntilHeld(), "the first kept report reached the computer")
            try await logOutAndPairAgain(model, endpoint, sandbox)
            #expect(!model.sendingKeptReports, "the new login can send its own")
            server.release()
            await run.value

            #expect(model.failureReports == FailureReports() && sandbox.cache.loadFailureReports() == FailureReports())
            #expect(Self.reportCalls(server) == 1, "the second report of the old login stays unsent")
        }
    }
}
