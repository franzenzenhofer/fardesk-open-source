/// The daemon counts name lengths in UTF-16 units (JavaScript `string.length`); Swift's `prefix` counts Characters,
/// so an emoji-heavy name that passed here was refused with 400. This cuts at the daemon's limit and never splits
/// a Character (an emoji with its modifiers stays whole or goes whole).
public enum UTF16Limit {
    public static func cut(_ text: String, to limit: Int) -> String {
        guard text.utf16.count > limit else { return text }
        var used = 0
        var kept = String()
        for character in text {
            used += character.utf16.count
            if used > limit { break }
            kept.append(character)
        }
        return kept
    }
}
