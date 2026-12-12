import FardeskModels
import Foundation
import Testing

/// URL encoding (M26), the daemon's name limit (M37), telemetry reports (L27), relay freshness (L27).
struct EncodingNamesTelemetryRelayTests {
    // MARK: M26

    @Test func aQueryValueKeepsPlusSpaceAmpersandAndEqualsApart() throws {
        let query = URLEncoding.query([URLQueryItem(name: "path", value: "/dev/c++-tools/a b&c=d.txt")])
        #expect(query == "path=%2Fdev%2Fc%2B%2B-tools%2Fa%20b%26c%3Dd.txt")
        let parsed = try #require(URLComponents(string: "http://x/?" + query)?.percentEncodedQueryItems)
        #expect(parsed.first?.value?.removingPercentEncoding == "/dev/c++-tools/a b&c=d.txt")
    }

    @Test func aQueryNameIsEncodedAndAValuelessItemStaysBare() {
        #expect(URLEncoding.query([URLQueryItem(name: "a b", value: nil), URLQueryItem(name: "x", value: "1")]) == "a%20b&x=1")
        #expect(URLEncoding.query([]) == "")
    }

    @Test func aPathSegmentKeepsEverySlashEncoded() {
        #expect(URLEncoding.segment("a/b c") == "a%2Fb%20c")
    }

    // MARK: M37

    @Test func theNameLimitCountsUTF16UnitsLikeTheDaemon() {
        let emoji = "\u{1F41B}"
        #expect(emoji.utf16.count == 2 && emoji.count == 1)
        let cut = SessionLabelName.normalised(String(repeating: emoji, count: 80), title: nil)
        #expect(cut?.utf16.count == SessionLabelName.maxLength, "80 UTF-16 units, not 80 Characters")
        #expect(cut?.count == 40)
        let typed = String(repeating: emoji, count: 40)
        #expect(MachineDisplayName.exceedsLimit(typed) && MachineDisplayName.clean(typed) == typed, "a sent name is never cut")
        #expect(MachineDisplayName.limited(typed).utf16.count == MachineDisplayName.maxLength)
        #expect(!MachineDisplayName.exceedsLimit(String(repeating: emoji, count: 20)))
    }

    @Test func cuttingNeverSplitsACharacter() {
        let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}"
        #expect(family.count == 1 && family.utf16.count == 8)
        #expect(UTF16Limit.cut("ab" + family, to: 5) == "ab", "the family does not fit whole, so it goes whole")
        #expect(UTF16Limit.cut("ab" + family, to: 10) == "ab" + family)
        #expect(UTF16Limit.cut("short", to: 80) == "short")
    }

    // MARK: L27

    @Test func aReportCanNeverCarryAnEmptyRequiredField() {
        let report = TelemetryReport(
            at: Date(), message: "", area: " ", appVersion: "", build: "\n", platform: "",
            code: "", machine: " ", sessionId: ""
        )
        for field in [report.message, report.area, report.appVersion, report.build, report.platform] {
            #expect(field == TelemetryReport.emptyFieldText)
        }
        #expect(report.code == nil && report.machine == nil && report.sessionId == nil)
    }

    @Test func aStoredReportWithAnEmptyFieldIsReadAsAValidOne() throws {
        let json = #"{"id":"a","at":"2026-11-25T10:00:00.000Z","message":"m","area":"","appVersion":"1","build":"2","platform":"p","code":""}"#
        let report = try FardeskJSON.makeDecoder().decode(TelemetryReport.self, from: Data(json.utf8))
        #expect(report.area == TelemetryReport.emptyFieldText && report.code == nil)
        let again = try FardeskJSON.makeDecoder().decode(TelemetryReport.self, from: FardeskJSON.makeEncoder().encode(report))
        #expect(again == report)
    }

    private static let relayNow = Date(timeIntervalSince1970: 1_795_500_000)

    private func freshRelayRecord() throws -> RelayFreshness {
        RelayFreshness(defaults: try #require(UserDefaults(suiteName: "fardesk.test.\(UUID().uuidString)")))
    }

    private func push(_ sentAt: Int) -> RelayPushContent {
        RelayPushContent(title: "t", body: "b", threadId: "s", category: "DONE", data: [:], sentAt: sentAt)
    }

    @Test func aPushFromTheFarFutureDoesNotPoisonTheNewestSeen() throws {
        let seen = try freshRelayRecord()
        let now = Self.relayNow
        #expect(!seen.admit(push(1_795_500_000 + 86_400), relayId: "r", now: now), "a day ahead of the clock is refused")
        #expect(seen.newest(relayId: "r") == nil)
        #expect(seen.admit(push(1_795_500_100), relayId: "r", now: now), "a real push after it still shows")
        #expect(seen.admit(push(1_795_500_200), relayId: "r", now: now))
    }

    @Test func anOlderPushAfterANewerOneIsRefusedAndTheNewestStays() throws {
        let seen = try freshRelayRecord()
        let now = Self.relayNow
        #expect(seen.admit(push(1_795_499_100), relayId: "r", now: now))
        #expect(!seen.admit(push(1_795_499_090), relayId: "r", now: now), "older than the newest shown")
        #expect(!seen.admit(push(1_795_499_095), relayId: "r", now: now), "still older than the newest shown")
        #expect(seen.newest(relayId: "r") == 1_795_499_100)
        #expect(seen.admit(push(1_795_499_100), relayId: "r", now: now), "the same send time shows again")
    }
}
