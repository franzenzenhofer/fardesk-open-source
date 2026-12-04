import FardeskModels
import Foundation
import Testing

/// Feature "failure-records" (#218): an error answer may name the failure record the computer wrote. An older daemon
/// sends none, and an older app, which knows only code and message, reads the answer as before.
struct FailureIdContractTests {
    private func response(_ name: String) throws -> ErrorResponse {
        let data = try Data(contentsOf: FixtureCatalog.fixturesDirectory.appending(path: "ErrorResponse/\(name).json"))
        return try FardeskJSON.makeDecoder().decode(ErrorResponse.self, from: data)
    }

    /// The error body of an app before the feature.
    private struct OlderErrorBody: Decodable, Equatable {
        let code: ErrorCode
        let message: String
    }

    private struct OlderErrorResponse: Decodable, Equatable {
        let error: OlderErrorBody
    }

    @Test func aRecordedFailureNamesItsRecord() throws {
        #expect(try response("internalRecorded").error.failureId == "f-3fa9c1d07be24a68")
        let start = try response("startFailedRecorded").error
        #expect(start.code == .conflict)
        #expect(start.failureId == "f-0b7d2e94c1a85f36")
    }

    @Test func anOlderDaemonsAnswerHasNone() throws {
        #expect(try response("internal").error.failureId == nil)
        #expect(try response("conflict").error.failureId == nil)
    }

    @Test func anOlderAppReadsTheAnswerAsBefore() throws {
        let data = try Data(contentsOf: FixtureCatalog.fixturesDirectory.appending(path: "ErrorResponse/startFailedRecorded.json"))
        let older = try JSONDecoder().decode(OlderErrorResponse.self, from: data)
        #expect(older == OlderErrorResponse(error: OlderErrorBody(code: .conflict, message: "Pi ended while starting: no provider is set up")))
    }

    @Test func anIdThisBuildCannotReadIsNoneAndNeverFailsTheAnswer() throws {
        for json in [#"{"error":{"code":"internal","message":"x","failureId":42}}"#, #"{"error":{"code":"internal","message":"x","failureId":""}}"#] {
            let body = try JSONDecoder().decode(ErrorResponse.self, from: Data(json.utf8)).error
            #expect(body.failureId == nil)
            #expect(body.message == "x")
        }
    }

    @Test func anIdIsWrittenOnlyWhenThereIsOne() throws {
        let withId = try JSONEncoder().encode(ErrorBody(code: .internal, message: "x", failureId: "f-1"))
        #expect(String(decoding: withId, as: UTF8.self).contains("\"failureId\":\"f-1\""))
        let without = try JSONEncoder().encode(ErrorBody(code: .internal, message: "x"))
        #expect(!String(decoding: without, as: UTF8.self).contains("failureId"))
    }
}
