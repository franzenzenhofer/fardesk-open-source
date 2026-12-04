/// Optional fields the daemon may leave out (docs/VERSIONING.md, section 3: tolerant reading). The two ways differ only
/// in what a value of the wrong type does:
/// - `tolerant(_:forKey:)` and `tolerant(_:forKey:default:)`: a missing key, a null or a value that does not read as `T`
///   gives nil or the default. For a field where one odd value must never fail the whole answer.
/// - `decode(_:forKey:default:)`: a missing key or a null gives the default; a value of the wrong type fails, exactly as
///   `decodeIfPresent` does.
extension KeyedDecodingContainer {
    func tolerant<T: Decodable>(_ type: T.Type, forKey key: Key) -> T? {
        try? decodeIfPresent(type, forKey: key)
    }

    func tolerant<T: Decodable>(_ type: T.Type, forKey key: Key, default fallback: T) -> T {
        tolerant(type, forKey: key) ?? fallback
    }

    func decode<T: Decodable>(_ type: T.Type, forKey key: Key, default fallback: T) throws -> T {
        try decodeIfPresent(type, forKey: key) ?? fallback
    }
}
