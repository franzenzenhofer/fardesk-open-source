import FardeskModels
import Foundation

/// The lifeline of docs/VERSIONING.md, section 5: three routes that keep their shape in every major.
extension FardeskAPI {
    /// A release package carries about 2 MB; relaying it to a slow machine can take longer than the usual call.
    public static let updateTimeout: TimeInterval = 300
    public static let updateSha256Header = "X-Fardesk-Package-Sha256"
    /// Feature `signed-update` (public/docs/RELEASE-SIGNING.md): the package's signature document, base64 of its JSON text.
    public static let updateSignatureHeader = "X-Fardesk-Package-Signature"
    /// A signature document is about 250 bytes; the daemon reads nothing larger (MAX_SIGNATURE_BYTES).
    public static let maxSignatureBytes = 4096

    /// The release package this machine runs (the gzip tarball its own installer used).
    public func updatePackage() async throws -> Data {
        try await sendRaw(APIRequest(method: .get, segments: ["v1", "update", "package"], timeout: Self.updateTimeout))
    }

    /// The signature document of that package, the exact JSON text the machine serves (feature `signed-update`). Nil when
    /// it has none: a 404, which is also what a machine older than the feature answers (no such route), or a body too
    /// large to be one.
    public func updateSignature() async throws -> Data? {
        do {
            let text = try await sendRaw(APIRequest(method: .get, segments: ["v1", "update", "signature"], timeout: Self.updateTimeout))
            return text.count <= Self.maxSignatureBytes ? text : nil
        } catch FardeskAPIError.server(404, _) {
            return nil
        }
    }

    /// Posts a release package; the machine checks `sha256` (hex), answers at once and installs in the background.
    /// `signature` (the document `updateSignature()` returned) travels in its header: a machine that trusts a publisher
    /// key installs only a package whose signature verifies, an older machine ignores the header.
    public func installUpdate(package: Data, sha256: String, signature: Data? = nil) async throws {
        var headers = [Self.updateSha256Header: sha256]
        if let signature { headers[Self.updateSignatureHeader] = signature.base64EncodedString() }
        let request = APIRequest(
            method: .post, segments: ["v1", "machine", "update"], body: package, contentType: "application/gzip",
            headers: headers, timeout: Self.updateTimeout
        )
        let started: MachineUpdateResult = try await send(request)
        guard started.ok else { throw FardeskAPIError.decoding("the machine did not take the update") }
    }

    /// Asks the hub to fetch the package from the newest machine and push it to every older one.
    public func hubUpdateAll() async throws -> HubUpdateResult {
        try await send(APIRequest(method: .post, segments: ["v1", "hub", "update-all"], timeout: Self.updateTimeout))
    }
}

