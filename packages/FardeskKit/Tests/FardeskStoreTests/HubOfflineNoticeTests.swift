import FardeskClient
import FardeskFixtures
import FardeskModels
import FardeskStore
import Foundation
import Testing

/// A hub that could not reach a computer says so in words and sends when that computer last answered as its own field:
/// the app shows that time in the phone's own time zone, never as an ISO time in UTC. An older hub sends no field.
struct HubOfflineNoticeTests {
    private let athens = TimeZone(identifier: "Europe/Athens")!

    private func refusal(_ name: String) throws -> FardeskAPIError {
        .server(status: 503, response: try Fixtures.decode(ErrorResponse.self, "ErrorResponse", name))
    }

    private func date(_ iso: String) throws -> Date {
        try #require(ISO8601DateFormatter().date(from: iso))
    }

    @Test func theHubsWordsGetTheLastAnswerInThePhonesTimeZone() throws {
        let error = try refusal("machineOffline")
        #expect(error.machineOfflineMessage?.hasPrefix("The hub could not reach Studio. ") == true)
        // 07:18 UTC is 09:18 in Athens (UTC+2 in November).
        let sameDay = error.machineOfflineNotice(timeZone: athens, now: try date("2026-11-16T15:00:00Z"))
        #expect(sameDay?.hasSuffix("Detail: no answer within 10 s. It last answered at 09:18.") == true)
        let nextDay = error.machineOfflineNotice(timeZone: athens, now: try date("2026-11-17T15:00:00Z"))
        #expect(nextDay?.hasSuffix("It last answered at 16 Nov, 09:18.") == true)
    }

    @Test func noTimeWhenTheComputerHasNotAnsweredSinceTheHubStarted() throws {
        let error = try refusal("machineOfflineNever")
        let notice = try #require(error.machineOfflineNotice(timeZone: athens, now: .now))
        #expect(notice.hasSuffix("It has not answered since the hub started."))
        #expect(!notice.contains("last answered at"))
    }

    @Test func anOlderHubsWordsStayAsTheyAre() throws {
        let error = try refusal("machineOfflineOlderHub")
        #expect(error.machineOfflineNotice(timeZone: athens, now: .now) == "Studio is offline: no answer within 5 s; last seen 2026-11-16T07:18:00.000Z")
    }

    @Test func aFailedActionSaysWhenTheComputerLastAnswered() throws {
        let detail = ErrorText.detail(try refusal("machineOffline"))
        #expect(detail.hasPrefix("The hub could not reach Studio. "))
        #expect(detail.contains("It last answered at "))
        #expect(!detail.contains("2026-11-16T"))
    }

    @Test func aValueThisBuildCannotReadIsNoTimeAndNeverFailsTheAnswer() throws {
        let json = #"{"error":{"code":"machine_offline","message":"The hub could not reach Studio.","lastAnswered":42}}"#
        let body = try FardeskJSON.makeDecoder().decode(ErrorResponse.self, from: Data(json.utf8)).error
        #expect(body.lastAnswered == nil)
        #expect(body.message == "The hub could not reach Studio.")
    }
}
