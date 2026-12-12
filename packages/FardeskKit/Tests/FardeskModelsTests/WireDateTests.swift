import FardeskModels
import Foundation
import Testing

/// Issue #345: one wire date format, in `FardeskJSON`, for the coder and for every query and demo date.
struct WireDateTests {
    @Test func oneFormatAndOneParseForEveryWireDate() throws {
        let date = Date(timeIntervalSince1970: 1_763_110_800.25)
        #expect(FardeskJSON.format(date) == "2025-11-14T09:00:00.250Z")
        #expect(try FardeskJSON.parse("2025-11-14T09:00:00.250Z") == date)
        #expect(try FardeskJSON.parse("2025-11-14T09:00:00Z") == Date(timeIntervalSince1970: 1_763_110_800), "the contract allows no fraction")
        #expect(throws: (any Error).self) { try FardeskJSON.parse("yesterday") }
        let encoded = try FardeskJSON.makeEncoder().encode([date])
        #expect(String(decoding: encoded, as: UTF8.self) == #"["2025-11-14T09:00:00.250Z"]"#)
    }
}
