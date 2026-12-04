import Foundation

/// A small value the app writes into the app group for its extensions (widget, notification extension) to read:
/// one JSON form, ISO dates, sorted keys, so every reader decodes what every writer wrote.
public protocol SharedSnapshot: Codable {}

extension SharedSnapshot {
    public func encoded() throws -> Data {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.sortedKeys]
        return try encoder.encode(self)
    }

    public static func decode(_ data: Data) throws -> Self {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(Self.self, from: data)
    }
}
