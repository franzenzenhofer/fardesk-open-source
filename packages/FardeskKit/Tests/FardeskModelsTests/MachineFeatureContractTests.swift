import FardeskModels
import Foundation
import Testing

/// Every feature the app decides on is a name the daemon announces: its `FEATURES` and `HUB_FEATURES` lists
/// (`contract/features.ts`), or a name it adds at runtime (an exported `..._FEATURE` constant). A case the daemon never
/// announces would keep its feature off on every machine.
struct MachineFeatureContractTests {
    private static var daemonSources: URL {
        var root = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { root.deleteLastPathComponent() }
        return root.appending(path: "daemon/fardeskd/src")
    }

    /// The quoted names of `features.ts`, plus the value of every exported runtime feature constant.
    private static func announcedNames() throws -> Set<String> {
        let lists = try String(contentsOf: daemonSources.appending(path: "contract/features.ts"), encoding: .utf8)
        var names = Set(lists.matches(of: /"([a-z0-9-]+)"/).map { String($0.output.1) })
        let files = try #require(FileManager.default.enumerator(at: daemonSources, includingPropertiesForKeys: nil))
        for case let file as URL in files where file.pathExtension == "ts" && !file.lastPathComponent.hasSuffix(".test.ts") {
            let text = try String(contentsOf: file, encoding: .utf8)
            names.formUnion(text.matches(of: /export const [A-Z_]+_FEATURE = "([a-z0-9-]+)"/).map { String($0.output.1) })
        }
        return names
    }

    @Test func everyCaseIsANameTheDaemonAnnounces() throws {
        let announced = try Self.announcedNames()
        #expect(announced.contains("chat-image"), "the daemon's feature list was not read")
        for feature in MachineFeature.allCases {
            #expect(announced.contains(feature.rawValue), "\(feature.rawValue) is not announced by the daemon")
        }
    }
}
