import FardeskModels
import Foundation
import Testing

/// "Change model" contract (feature "change-model", capability "model", `POST /v1/sessions/:id/model`).
struct ChangeModelContractTests {
    private func fixture(_ name: String) throws -> Data {
        try Data(contentsOf: FixtureCatalog.fixturesDirectory.appending(path: "SetModelRequest/\(name).json"))
    }

    @Test(arguments: [("named", "sonnet"), ("defaultModel", nil)] as [(String, String?)])
    func theRequestEncodesToTheFixtureShape(name: String, model: String?) async throws {
        let sent = try FardeskJSON.makeEncoder().encode(SetModelRequest(model: model))
        #expect(try canonicalJSON(sent) == canonicalJSON(fixture(name)))
    }

    @Test func theDefaultIsSentAsAnExplicitNull() throws {
        let sent = try FardeskJSON.makeEncoder().encode(SetModelRequest(model: nil))
        #expect(String(decoding: sent, as: UTF8.self) == #"{"model":null}"#)
    }

    @Test func theNewNamesDecodeAndAnOldOrNewUnknownNameStaysUnknown() throws {
        let decoder = JSONDecoder()
        #expect(try decoder.decode(SessionCapability.self, from: Data(#""model""#.utf8)) == .model)
        #expect(try decoder.decode(SessionCapability.self, from: Data(#""not-yet-invented""#.utf8)) == .unknown)
        #expect(MachineFeature(rawValue: "change-model") == .changeModel)
        #expect(MachineFeature(rawValue: "not-yet-invented") == nil)
    }
}
