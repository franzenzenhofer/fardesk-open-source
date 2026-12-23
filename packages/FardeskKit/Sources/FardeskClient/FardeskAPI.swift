import FardeskModels
import Foundation

/// One HTTP call: everything the request core needs, nothing about the route's meaning.
struct APIRequest {
    enum Method: String {
        case get = "GET"
        case post = "POST"
        case delete = "DELETE"
    }

    let method: Method
    let segments: [String]
    var query: [URLQueryItem] = []
    var body: Data?
    /// Defaults to JSON; attachments send raw bytes with their own media type.
    var contentType = "application/json"
    var headers: [String: String] = [:]
    /// Overrides the client's timeout for calls that legitimately take long (see `FardeskAPI.slowTimeout`).
    var timeout: TimeInterval?
    /// Hears the bytes of `body` sent so far (an attachment upload); nil for every other call.
    var progress: (@Sendable (Int64) -> Void)?
}

/// The HTTP client for one machine. One generic request core, one method per daemon route.
public struct FardeskAPI: Sendable {
    public static let defaultTimeout: TimeInterval = 15
    /// Starting a Claude session (new, fork, resume, take over) waits for Claude to come up, and an
    /// upload can be 20 MB: on a busy machine both take longer than `defaultTimeout`.
    public static let slowTimeout: TimeInterval = 120
    /// Sending a message: a lost answer makes the outbox resend, so the call is given long enough to come back on a weak link.
    public static let sendTimeout: TimeInterval = 30
    /// `/compact` answers once Claude wrote the summary: up to 180 s on the machine, 240 s through the hub.
    public static let compactTimeout: TimeInterval = 300

    public let baseURL: URL
    public let token: String?
    public let timeout: TimeInterval
    /// The computer that stands in for the hub, when the calls go there.
    public let standIn: String?
    private let session: URLSession

    public init(baseURL: URL, token: String?, timeout: TimeInterval = defaultTimeout, standIn: String? = nil) {
        self.baseURL = baseURL
        self.token = token
        self.timeout = timeout
        self.standIn = standIn
        session = FardeskSessions.http
    }

    /// The body of a 2xx answer as it came, for routes that return bytes instead of JSON.
    func sendRaw(_ request: APIRequest) async throws -> Data {
        let (data, response) = try await transfer(urlRequest(for: request), progress: request.progress)
        guard let http = response as? HTTPURLResponse else {
            throw FardeskAPIError.decoding("not an HTTP response")
        }
        guard (200..<300).contains(http.statusCode) else {
            throw serverError(status: http.statusCode, data: data)
        }
        return data
    }

    func send<Response: Decodable>(_ request: APIRequest, as type: Response.Type = Response.self) async throws -> Response {
        let data = try await sendRaw(request)
        do {
            return try FardeskJSON.makeDecoder().decode(Response.self, from: data)
        } catch {
            throw FardeskAPIError.decoding(String(describing: error))
        }
    }

    /// The base URL's own path (a hub serves machine `x` under `/m/x`), without a trailing slash.
    var pathPrefix: String {
        var prefix = baseURL.path(percentEncoded: true)
        while prefix.hasSuffix("/") { prefix.removeLast() }
        return prefix
    }

    func json<Body: Encodable>(_ body: Body) throws -> Data {
        try FardeskJSON.makeEncoder().encode(body)
    }

    private func transfer(_ request: URLRequest, progress: (@Sendable (Int64) -> Void)?) async throws -> (Data, URLResponse) {
        do {
            // A refusal before the connection (the tunnel is coming back) is tried again: nothing was sent.
            return try await TunnelRefusal.retrying { [session] in
                guard let progress, let body = request.httpBody else { return try await session.data(for: request) }
                // An upload task, so the system reports each step of the body; the same bytes, the same request otherwise.
                var upload = request
                upload.httpBody = nil
                return try await session.upload(for: upload, from: body, delegate: UploadCounter(progress))
            }
        } catch let error as URLError {
            if error.code == .cancelled { throw error }
            throw FardeskAPIError.transport(error)
        }
    }

    private func serverError(status: Int, data: Data) -> FardeskAPIError {
        guard let response = try? FardeskJSON.makeDecoder().decode(ErrorResponse.self, from: data) else {
            return .decoding("HTTP \(status) without a contract error body")
        }
        let error = FardeskAPIError.server(status: status, response: response)
        // Only the hub decides whether this device is logged in: for a stand-in that refuses its key, this device does
        // not get through to it, and nothing else follows from that.
        if let standIn, error.refusesLogin { return .transport(.refused(byStandIn: standIn)) }
        return error
    }

    func urlRequest(for request: APIRequest) throws -> URLRequest {
        var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false)
        let encoded = request.segments.map(URLEncoding.segment).joined(separator: "/")
        components?.percentEncodedPath = pathPrefix + "/" + encoded
        components?.percentEncodedQuery = request.query.isEmpty ? nil : URLEncoding.query(request.query)
        guard let url = components?.url else { throw FardeskAPIError.decoding("bad URL for \(baseURL)") }
        // The one network gate: whatever built this API value, only an http address on the tailnet is ever asked.
        guard MachineAddress.isAllowed(url) else { throw FardeskAPIError.insecureAddress(baseURL) }
        var urlRequest = URLRequest(url: url, timeoutInterval: request.timeout ?? timeout)
        urlRequest.httpMethod = request.method.rawValue
        urlRequest.httpBody = request.body
        if request.body != nil { urlRequest.setValue(request.contentType, forHTTPHeaderField: "Content-Type") }
        request.headers.forEach { urlRequest.setValue($1, forHTTPHeaderField: $0) }
        if let token { urlRequest.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        return urlRequest
    }
}
