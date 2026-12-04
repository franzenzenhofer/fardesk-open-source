@testable import FardeskModels
import Foundation
import Testing

/// The helper for optional fields (`TolerantField.swift`), one test per case: the key missing, null, a value of the
/// right type, a value of the wrong type, and a list with one wrong element. The last test proves that each helper
/// reads every case exactly as the hand-written line it replaced in the models.
struct TolerantFieldTests {
    private enum Key: String, CodingKey { case field }

    /// What each way of reading gives for one JSON object; nil in a strict slot means the read failed.
    private struct Reads: Decodable {
        let tolerant: [Int]?
        let tolerantDefault: [Int]
        let strictDefault: [Int]?
        // The hand-written forms the models used before the helper.
        let byHandTryDecodeIfPresent: [Int]?
        let byHandTryDecodeOrDefault: [Int]
        let byHandTryDecodeIfPresentOrDefault: [Int]
        let byHandStrictOrDefault: [Int]?

        init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: Key.self)
            tolerant = c.tolerant([Int].self, forKey: .field)
            tolerantDefault = c.tolerant([Int].self, forKey: .field, default: [0])
            strictDefault = try? c.decode([Int].self, forKey: .field, default: [0])
            byHandTryDecodeIfPresent = try? c.decodeIfPresent([Int].self, forKey: .field)
            byHandTryDecodeOrDefault = (try? c.decode([Int].self, forKey: .field)) ?? [0]
            byHandTryDecodeIfPresentOrDefault = (try? c.decodeIfPresent([Int].self, forKey: .field)) ?? [0]
            byHandStrictOrDefault = try? (c.decodeIfPresent([Int].self, forKey: .field) ?? [0])
        }
    }

    private static let missing = "{}"
    private static let null = #"{"field":null}"#
    private static let right = #"{"field":[1,2]}"#
    private static let wrong = #"{"field":"two"}"#
    private static let oneWrongElement = #"{"field":[1,"two"]}"#

    private func reads(_ json: String) throws -> Reads {
        try JSONDecoder().decode(Reads.self, from: Data(json.utf8))
    }

    @Test func aMissingKeyGivesNilOrTheDefault() throws {
        let r = try reads(Self.missing)
        #expect(r.tolerant == nil && r.tolerantDefault == [0] && r.strictDefault == [0])
    }

    @Test func aNullGivesNilOrTheDefault() throws {
        let r = try reads(Self.null)
        #expect(r.tolerant == nil && r.tolerantDefault == [0] && r.strictDefault == [0])
    }

    @Test func aValueOfTheRightTypeIsRead() throws {
        let r = try reads(Self.right)
        #expect(r.tolerant == [1, 2] && r.tolerantDefault == [1, 2] && r.strictDefault == [1, 2])
    }

    @Test func aValueOfTheWrongTypeIsNilOrTheDefaultOnlyWhenTolerant() throws {
        let r = try reads(Self.wrong)
        #expect(r.tolerant == nil && r.tolerantDefault == [0])
        #expect(r.strictDefault == nil, "the strict read fails on a wrong type, as decodeIfPresent does")
    }

    @Test func oneWrongElementCountsAsAWrongValueForTheWholeField() throws {
        let r = try reads(Self.oneWrongElement)
        #expect(r.tolerant == nil && r.tolerantDefault == [0])
        #expect(r.strictDefault == nil)
    }

    @Test(arguments: [missing, null, right, wrong, oneWrongElement])
    func eachHelperReadsLikeTheLineItReplaced(json: String) throws {
        let r = try reads(json)
        #expect(r.tolerant == r.byHandTryDecodeIfPresent)
        #expect(r.tolerantDefault == r.byHandTryDecodeOrDefault)
        #expect(r.tolerantDefault == r.byHandTryDecodeIfPresentOrDefault)
        #expect(r.strictDefault == r.byHandStrictOrDefault)
    }
}
