import Foundation

/// The one percent-encoding of every URL piece the app builds: a path segment (machine name, session id) and a query.
public enum URLEncoding {
    /// A path segment keeps every "/" encoded.
    public static let segmentAllowed: CharacterSet = {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove(charactersIn: "/")
        return allowed
    }()

    /// A query name or value: only the unreserved characters stay. `URLComponents` leaves "+" in a value, and the
    /// daemon's router reads it as a space, so "c++" would arrive as "c  ".
    private static let queryAllowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

    public static func segment(_ text: String) -> String {
        text.addingPercentEncoding(withAllowedCharacters: segmentAllowed) ?? text
    }

    /// `name=value&name2=value2`, already percent-encoded (set it as `percentEncodedQuery`, never through
    /// `queryItems`, which would not encode "+" or "&" the same way).
    public static func query(_ items: [URLQueryItem]) -> String {
        items.map { item in
            let name = encodeQuery(item.name)
            return item.value.map { "\(name)=\(encodeQuery($0))" } ?? name
        }.joined(separator: "&")
    }

    private static func encodeQuery(_ text: String) -> String {
        text.addingPercentEncoding(withAllowedCharacters: queryAllowed) ?? text
    }
}
