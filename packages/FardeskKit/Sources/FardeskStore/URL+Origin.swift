import Foundation

extension URL {
    /// Same scheme, host and port: the hub's address and a pairing link for it name one daemon. Host names have no
    /// case, and a missing port is the scheme's default port ("http://h" and "http://h:80" are one origin).
    public func sameOrigin(as other: URL) -> Bool {
        scheme?.lowercased() == other.scheme?.lowercased() && host()?.lowercased() == other.host()?.lowercased()
            && effectivePort == other.effectivePort
    }

    private var effectivePort: Int? {
        if let port { return port }
        switch scheme?.lowercased() {
        case "http": return 80
        case "https": return 443
        default: return nil
        }
    }
}
