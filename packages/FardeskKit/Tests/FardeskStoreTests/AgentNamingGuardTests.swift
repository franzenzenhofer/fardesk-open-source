import Foundation
import Testing

/// Rule 1 of PLAN-AGENT-ADAPTERS on the app side: no Swift source names a concrete agent. Only `Enums.swift` (the
/// tolerant `AgentKind`) and `SessionCapabilities.swift` (`LegacyCapabilities`, the rules of an app that predates
/// `agentCapabilities`) may. Everything else works on `agentID`, `capabilities` and `Machine.agents`, which arrive as data.
struct AgentNamingGuardTests {
    private static let allowed: Set<String> = ["Enums.swift", "SessionCapabilities.swift"]
    /// An agent case (`.claude`, `case claude`) or an agent id as a string literal (`"codex"`), nothing else: a word in a comment or in
    /// another name (`claudeDialogs`) does not count.
    private static let naming = try! NSRegularExpression(pattern: #"(\.(claude|codex)\b)|(\bcase\s+(claude|codex)\b)|("(claude|codex)")"#)

    private static var repositoryRoot: URL {
        URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    }

    private static func sources(under folder: String) throws -> [URL] {
        let root = repositoryRoot.appendingPathComponent(folder)
        let enumerator = try #require(FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil), "\(folder) is not there")
        return enumerator.compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" }
    }

    private static func offenders(in folder: String) throws -> [String] {
        try sources(under: folder).compactMap { file in
            guard !allowed.contains(file.lastPathComponent) else { return nil }
            let text = try String(contentsOf: file, encoding: .utf8)
            let code = text.split(separator: "\n", omittingEmptySubsequences: false).filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }.joined(separator: "\n")
            let range = NSRange(code.startIndex..., in: code)
            return naming.firstMatch(in: code, range: range) == nil ? nil : file.lastPathComponent
        }.sorted()
    }

    @Test func thePackageSourcesNameNoConcreteAgent() throws {
        #expect(try Self.offenders(in: "packages/FardeskKit/Sources") == [])
    }

    @Test func theAppSourcesNameNoConcreteAgent() throws {
        #expect(try Self.offenders(in: "apps/Fardesk/Sources") == [])
    }

    @Test func theGuardSeesAnAgentCaseAndALiteral() {
        for line in ["let a = AgentKind.claude", "case codex", "let b = \"codex\""] {
            #expect(Self.naming.firstMatch(in: line, range: NSRange(line.startIndex..., in: line)) != nil)
        }
        for line in ["case claudeDialogs = \"claude-dialogs\"", "// a Codex chat today", "let c = agent.displayName"] {
            #expect(Self.naming.firstMatch(in: line, range: NSRange(line.startIndex..., in: line)) == nil)
        }
    }

    @Test func theScannedFoldersAreThere() throws {
        #expect(try Self.sources(under: "packages/FardeskKit/Sources").count > 50)
        #expect(try Self.sources(under: "apps/Fardesk/Sources").count > 50)
    }
}
