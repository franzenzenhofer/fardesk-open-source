import Foundation

/// A computer that takes over while the hub is away (feature `stand-in`): its name in the hub's list and its own address.
public struct HubStandIn: Codable, Sendable, Hashable {
    public let name: String
    public let url: URL

    public init(name: String, url: URL) {
        self.name = name
        self.url = url
    }

    /// From the hub or from disk, it obeys the same rule as every saved computer: an address in the tailnet and nothing else.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        url = try MachineAddress.require(try c.decode(URL.self, forKey: .url), otherwise: .address)
    }
}

/// Contract name `StandInKeys` (`POST /v1/hub/stand-in-keys`): this device's own key for each stand-in that answers now, and
/// the ones that give it none. A stand-in in neither list did not answer: ask again.
public struct StandInKeys: Codable, Sendable, Hashable {
    public struct Key: Codable, Sendable, Hashable {
        public let name: String
        public let url: URL
        public let token: String

        public init(name: String, url: URL, token: String) {
            self.name = name
            self.url = url
            self.token = token
        }
    }

    public let standIns: [Key]
    public let refused: [String]

    public init(standIns: [Key], refused: [String] = []) {
        self.standIns = standIns
        self.refused = refused
    }
}
