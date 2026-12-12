import Foundation

/// The single place that defines how Fardesk wire JSON is encoded and decoded, and how a wire date is written and read
/// (also in query strings and the demo's data).
public enum FardeskJSON {
    /// Writes milliseconds, like the daemon's `toISOString()`. Reading with it also takes a time without fraction
    /// digits (`2026-12-10T08:00:00Z`), which the contract (`z.iso.datetime()`) allows.
    private static let timestampStyle = Date.ISO8601FormatStyle(includingFractionalSeconds: true)

    /// A date as the wire writes it.
    public static func format(_ date: Date) -> String {
        timestampStyle.format(date)
    }

    /// A wire date, with or without fraction digits; throws on anything else.
    public static func parse(_ text: String) throws -> Date {
        try timestampStyle.parse(text)
    }

    public static func makeDecoder() -> JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            try parse(try decoder.singleValueContainer().decode(String.self))
        }
        return decoder
    }

    public static func makeEncoder() -> JSONEncoder {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        encoder.dateEncodingStrategy = .custom { date, encoder in
            var container = encoder.singleValueContainer()
            try container.encode(format(date))
        }
        return encoder
    }
}
