import FardeskModels
import Foundation

/// The session a push notification is about, as the daemon puts it into `userInfo`.
public struct PushTarget: Equatable, Sendable {
    public let machine: String
    public let sessionID: String
    public let requestID: String?

    public init(machine: String, sessionID: String, requestID: String?) {
        self.machine = machine
        self.sessionID = sessionID
        self.requestID = requestID
    }
}

/// What a tapped notification, one of its actions or a silent push asks the app to do.
public enum PushAction: Equatable, Sendable {
    case open(PushTarget)
    case decide(PermissionDecision, PushTarget)
    case reply(String, PushTarget)
    case answer(String, PushTarget)
    case wipe

    public static let defaultActionIdentifier = "com.apple.UNNotificationDefaultActionIdentifier"
    public static let allowIdentifier = "ALLOW"
    public static let denyIdentifier = "DENY"
    public static let replyIdentifier = "REPLY"
    public static let openIdentifier = "OPEN"

    private static let wipeCommand = "wipe"

    /// Maps a notification response (or a silent push with any identifier) to an action.
    /// Nil when the payload misses what the action needs. A wipe is only returned when `wipeAllowed` (WipeGate says so): the
    /// `command` key of the payload alone never wipes anything (SEC-08).
    public static func parse(actionIdentifier: String, userInfo: [String: String], text: String?, wipeAllowed: Bool = false) -> PushAction? {
        if wipeAllowed && userInfo["command"] == wipeCommand { return .wipe }
        guard let machine = userInfo["machine"], let sessionID = userInfo["sessionId"] else { return nil }
        let target = PushTarget(machine: machine, sessionID: sessionID, requestID: userInfo["requestId"])
        switch actionIdentifier {
        case allowIdentifier: return target.requestID == nil ? nil : .decide(.allow, target)
        case denyIdentifier: return target.requestID == nil ? nil : .decide(.deny, target)
        case replyIdentifier: return reply(text, target)
        case defaultActionIdentifier, openIdentifier: return .open(target)
        default: return nil
        }
    }

    /// A reply to a question push answers the request; a reply to a done push is a new message.
    private static func reply(_ text: String?, _ target: PushTarget) -> PushAction? {
        guard let text, !text.isEmpty else { return nil }
        return target.requestID == nil ? .reply(text, target) : .answer(text, target)
    }

    /// The text values of a push payload, the only ones an action reads.
    public static func strings(_ userInfo: [AnyHashable: Any]) -> [String: String] {
        userInfo.reduce(into: [:]) { result, pair in
            if let key = pair.key as? String, let value = pair.value as? String { result[key] = value }
        }
    }

    /// The one way from a delivered push (silent, or tapped with `actionIdentifier`) to its action: the text values,
    /// the wipe gate on the whole payload (a sealed wipe is inside it), then `parse`. Also returns the text values.
    public static func decode(
        actionIdentifier: String, userInfo: [AnyHashable: Any], text: String?, vault: RelayKeyVault
    ) -> (action: PushAction, info: [String: String])? {
        let info = strings(userInfo)
        let wipeAllowed = WipeGate.allows(userInfo: userInfo, vault: vault)
        return parse(actionIdentifier: actionIdentifier, userInfo: info, text: text, wipeAllowed: wipeAllowed).map { ($0, info) }
    }
}

/// Taking a request notification off the screen once the request is resolved (#112, STATES.md notes under chat and
/// push). Two things report a resolution: the quiet "resolved" push (same collapse id as the request push) and the
/// live stream of the chat, which the app can see before any push arrives. Pure functions; the app target only
/// talks to `UNUserNotificationCenter`.
public enum PushWithdrawal {
    /// The `kind` of the daemon's withdrawal push.
    public static let resolvedKind = "resolved"

    /// A delivered notification as the withdrawal sees it.
    public struct Delivered: Equatable, Sendable {
        public let identifier: String
        public let requestID: String?

        public init(identifier: String, requestID: String?) {
            self.identifier = identifier
            self.requestID = requestID
        }
    }

    /// The request a "resolved" push withdraws; nil for every other push.
    public static func requestID(resolvedPush userInfo: [String: String]) -> String? {
        guard userInfo["kind"] == resolvedKind else { return nil }
        return userInfo["requestId"]
    }

    /// The request a live row of the chat's stream has resolved: answered, allowed, denied or expired. A row that still
    /// waits (on the phone, or at the computer: the hand-off push replaces the notification), is of a state this app
    /// does not know, or is not a request gives nil.
    public static func requestID(resolvedBy activity: Activity) -> String? {
        switch activity {
        case .permission(let permission):
            [.allowed, .denied, .expired].contains(permission.state) ? permission.requestId : nil
        case .question(let question):
            [.answered, .expired].contains(question.state) ? question.requestId : nil
        default: nil
        }
    }

    /// The delivered notifications of `requestID` that go, all but the one named in `keeping` (the withdrawal push itself).
    public static func staleIdentifiers(of requestID: String, in delivered: [Delivered], keeping identifier: String? = nil) -> [String] {
        delivered.filter { $0.requestID == requestID && $0.identifier != identifier }.map(\.identifier)
    }
}
