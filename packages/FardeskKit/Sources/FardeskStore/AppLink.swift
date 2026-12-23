import Foundation

/// What a `fardesk://` link asks of the app.
public enum AppLink: Equatable, Sendable {
    /// `fardesk://pair?d=...`: pair this device (`PairingLink` reads it).
    case pair
    /// `fardesk://chat/<computer>/<chat id>`: open a chat. The Coordinator names chats with it in its answers.
    case chat(computer: String, sessionID: String)

    public static let scheme = "fardesk"

    public init?(_ url: URL) {
        guard url.scheme == Self.scheme else { return nil }
        let parts = url.path(percentEncoded: true).split(separator: "/").compactMap { String($0).removingPercentEncoding }
        switch (url.host(), parts.count) {
        case ("pair", _): self = .pair
        case ("chat", 2): self = .chat(computer: parts[0], sessionID: parts[1])
        default: return nil
        }
    }
}

extension AppModel {
    /// The chat a tapped link names; nil when it is no chat link, or names a computer this app does not have.
    public func chat(linkedBy url: URL) -> SessionRef? {
        guard case .chat(let computer, let sessionID)? = AppLink(url),
              let machine = state.machines.first(where: { $0.endpoint.name == computer }) else { return nil }
        return SessionRef(machineID: machine.id, sessionID: sessionID)
    }
}
