import FardeskStore
import Foundation

/// The keyboard can commit an open suggestion right after a send and put the sent text back into the empty field in one
/// edit. Only such a jump (from empty to more than one character at once) is swallowed; typing, one character at a time,
/// never is, also when the same words are typed again within the window (`ComposerSendRule.returnWindow`).
enum ComposerKeyboardEcho {
    static func field(old: String, new: String, lastSent: String?, sentAt: Date?, now: Date) -> String {
        let isJump = old.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && new.trimmingCharacters(in: .whitespacesAndNewlines).count > 1
        guard isJump else { return new }
        return ComposerSendRule.fieldOnChange(current: new, lastSent: lastSent, sentAt: sentAt, now: now)
    }
}
