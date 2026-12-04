import Foundation

/// Decides whether a push may wipe this app (SEC-08). A wipe erases every pairing, so it is honoured only when it is
/// authentic:
/// - a sealed relay push that opened with this phone's key (nobody else has it, so the relay and Apple cannot forge it) and
///   carries `command: wipe` in its sealed data; or
/// - in direct APNs mode, a plain `command: wipe` push, and only while this app has no relay link at all.
/// A `command` in the outer (unsealed) part of a push is never trusted once any relay link exists.
public enum WipeGate {
    public static let command = "wipe"
    /// The payload key that carries it.
    public static let commandKey = "command"

    /// The rule, as data: what the push says outside, whether a relay link exists, and what the seal said (nil: no seal, or it did not open).
    public static func decide(outerCommand: String?, hasRelayLink: Bool, sealed: RelayPushContent?) -> Bool {
        if let sealed { return sealed.data["command"] == command }
        if hasRelayLink { return false }
        return outerCommand == command
    }

    /// The rule applied to a delivered push. A vault that cannot be read counts as "has a link": the outer command is then ignored.
    public static func allows(userInfo: [AnyHashable: Any], vault: RelayKeyVault, now: Date = Date()) -> Bool {
        let hasLink = ((try? vault.links().isEmpty) ?? false) == false
        let sealed = vault.content(forUserInfo: userInfo, now: now)
        return decide(outerCommand: userInfo[commandKey] as? String, hasRelayLink: hasLink, sealed: sealed)
    }
}
