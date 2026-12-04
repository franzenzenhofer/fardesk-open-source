import FardeskModels
import Foundation

/// What the relay gave this phone for one computer: the id of the registration and the secret that lets that computer send.
public struct RelayRegistration: Codable, Sendable, Hashable {
    public let relayId: String
    public let sendSecret: String

    public init(relayId: String, sendSecret: String) {
        self.relayId = relayId
        self.sendSecret = sendSecret
    }
}

public enum RelayAPIError: Error, Equatable, Sendable, LocalizedError {
    /// The relay address is not https.
    case insecureAddress(URL)
    case transport(String)
    /// The relay answered with this status.
    case refused(status: Int)
    case unreadableAnswer

    public var errorDescription: String? {
        switch self {
        case .insecureAddress(let url): "The relay address \(url.absoluteString) is not https"
        case .transport(let detail): "The relay could not be reached: \(detail)"
        case .refused(let status): "The relay refused the request (HTTP \(status))"
        case .unreadableAnswer: "The relay answered with something unreadable"
        }
    }
}

/// The phone's side of the push relay: registers this phone's push address and unregisters it again. The relay is the only
/// address besides the tailnet that Fardesk talks to; it sees the push address, a hash of the send secret and counters, never a text.
public struct RelayAPI: Sendable {
    public static let timeout: TimeInterval = 15

    public let baseURL: URL
    private let session: URLSession

    public init(baseURL: URL) throws {
        guard baseURL.scheme?.lowercased() == "https" else { throw RelayAPIError.insecureAddress(baseURL) }
        self.baseURL = baseURL
        session = FardeskSessions.relay
    }

    public func register(apnsToken: String, environment: APNsEnvironment) async throws -> RelayRegistration {
        struct Body: Encodable {
            let apnsToken: String
            let environment: String
        }
        let data = try await post("v1/register", Body(apnsToken: apnsToken, environment: environment.rawValue))
        guard let registration = try? JSONDecoder().decode(RelayRegistration.self, from: data) else { throw RelayAPIError.unreadableAnswer }
        return registration
    }

    public func unregister(_ registration: RelayRegistration) async throws {
        _ = try await post("v1/unregister", registration)
    }

    private func post<Body: Encodable>(_ path: String, _ body: Body) async throws -> Data {
        var request = URLRequest(url: baseURL.appending(path: path), timeoutInterval: Self.timeout)
        request.httpMethod = "POST"
        request.httpBody = try JSONEncoder().encode(body)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw RelayAPIError.transport(error.localizedDescription)
        }
        guard let http = response as? HTTPURLResponse else { throw RelayAPIError.unreadableAnswer }
        guard (200..<300).contains(http.statusCode) else { throw RelayAPIError.refused(status: http.statusCode) }
        return data
    }
}
