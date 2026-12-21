import FardeskModels
import Foundation
import Testing

/// docs/VERSIONING.md, section 3: every enum the daemon sends decodes a value this build does not know as `unknown`,
/// and keeps its raw value known values. One entry per enum; a new `TolerantEnum` must be listed here (the count
/// below fails when the kit grows an enum that is not).
struct UnknownEnumTests {
    struct Case: CustomTestStringConvertible, Sendable {
        let name: String
        let decodesUnknown: @Sendable (String) throws -> Bool
        var testDescription: String { name }

        init<T: TolerantEnum>(_ type: T.Type) {
            name = String(describing: type)
            decodesUnknown = { text in
                let json = Data("\"\(text)\"".utf8)
                return try JSONDecoder().decode(T.self, from: json) == T.unknown
            }
        }
    }

    private static let cases: [Case] = [
        Case(AgentKind.self), Case(EndedWhile.self), Case(SessionStatus.self), Case(WaitingReason.self),
        Case(ReplyMode.self), Case(ToolStatus.self), Case(PermissionState.self), Case(QuestionState.self),
        Case(PermissionDecision.self), Case(MachineOS.self), Case(APNsEnvironment.self), Case(NotificationType.self),
        Case(ErrorCode.self), Case(DetailKind.self), Case(DiffSign.self), Case(DialogState.self),
        Case(MachineUpdate.State.self), Case(HubUpdateMachine.Result.self), Case(TailscaleStatus.State.self),
        Case(TaskState.self), Case(SessionLabel.Source.self), Case(LabelRequest.Author.self),
        Case(TelemetryKind.self), Case(GhosttyAutomation.self), Case(ClosedSurface.self), Case(HubReason.self),
        Case(PairWindowState.self), Case(PushMode.self), Case(FolderGroup.self), Case(SessionCapability.self),
        Case(HeldOutcome.State.self), Case(HubMessageOutcome.State.self), Case(QueuedMessageStatus.State.self),
    ]

    @Test(arguments: cases)
    func aValueFromTheFutureDecodesAsUnknown(_ entry: Case) throws {
        #expect(try entry.decodesUnknown("from-the-future"))
        #expect(try entry.decodesUnknown(""))
    }

    @Test func everyEnumFileListsItsEnumsHere() throws {
        let sources = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/FardeskModels")
        let files = try FileManager.default.contentsOfDirectory(at: sources, includingPropertiesForKeys: nil)
        var declared = 0
        for file in files where file.pathExtension == "swift" {
            let text = try String(contentsOf: file, encoding: .utf8)
            declared += text.components(separatedBy: ": String, TolerantEnum").count - 1
        }
        #expect(declared == Self.cases.count, "a TolerantEnum was added or removed: update `cases`")
    }

    @Test func aPermissionModeFromTheFutureIsKeptAsOther() throws {
        let mode = try JSONDecoder().decode(PermissionMode.self, from: Data(#""telepathy""#.utf8))
        #expect(mode == .other("telepathy"))
        #expect(mode.rawValue == "telepathy")
    }

    @Test func aSessionWithEveryEnumFromTheFutureStillDecodes() throws {
        let json = Data(#"{"status":"from-the-future","waitingFor":"from-the-future","agent":"from-the-future","replyMode":"from-the-future"}"#.utf8)
        struct Probe: Decodable {
            let status: SessionStatus
            let waitingFor: WaitingReason
            let agent: AgentKind
            let replyMode: ReplyMode
        }
        let probe = try JSONDecoder().decode(Probe.self, from: json)
        #expect(probe.status == .unknown && probe.waitingFor == .unknown && probe.agent == .unknown && probe.replyMode == .unknown)
    }

    @Test func theUpdateLineNamesWhatToUpdate() {
        #expect(ContractVersion(ContractVersion.current - 1).mismatchText == machineTooOldText)
        #expect(ContractVersion(ContractVersion.current + 1).mismatchText == machineTooNewText)
        #expect(ContractVersion().mismatchText == nil)
        #expect(machineTooOldText.contains("Update this computer") && machineTooNewText.contains("Update the app"))
    }
}
