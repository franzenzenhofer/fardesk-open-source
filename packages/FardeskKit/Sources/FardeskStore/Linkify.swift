import Foundation

/// Links in chat text (#449): web addresses (`https://`, `http://`, `www.`) and mail addresses are found in the text
/// and made links, next to the `[text](url)` links the markdown parser already makes. Only the schemes http, https and
/// mailto; a dot in a file name (`main.py`) is no address; punctuation that ends a sentence is not part of the link;
/// inline code stays as it is. The colour and the underline are put on by the app (`LinkPalette`), so nothing here
/// changes how a text is laid out.
public enum Linkify {
    /// The schemes a tap may open.
    public static let schemes: Set<String> = ["http", "https", "mailto"]
    private static let trailing: Set<Character> = [".", ",", ";", ":", "!", "?", "'", "\"", ")", "]", "}", ">"]
    private static let closers: [Character: Character] = [")": "(", "]": "[", "}": "{"]

    // NSDataDetector is immutable after creation and safe to share between threads.
    private static let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)

    /// `text` with a link on every address in it that is not code and not a link already.
    public static func link(_ text: AttributedString) -> AttributedString {
        let string = String(text.characters)
        var result = text
        for found in addresses(in: string) {
            let start = result.characters.index(result.startIndex, offsetBy: found.offset)
            let end = result.characters.index(start, offsetBy: found.length)
            guard !result[start..<end].runs.contains(where: { $0.link != nil || isCode($0) }) else { continue }
            result[start..<end].link = found.url
        }
        return result
    }

    /// Own words: the text as it is (no markdown, so `*` and `_` stay) with the addresses as links. Detected once per
    /// text (`LinkCache`).
    public static func plain(_ text: String) -> AttributedString {
        LinkCache.shared.plain(text)
    }

    /// What `plain` found before, without scanning.
    public static func prepared(_ text: String) -> AttributedString? {
        LinkCache.shared.prepared(text)
    }

    /// `plain` off the caller's thread: a new bubble shows its words first and its links a moment later.
    public static func prepare(_ text: String) async -> AttributedString {
        if let found = prepared(text) { return found }
        return await Task.detached { plain(text) }.value
    }

    private static func isCode(_ run: AttributedString.Runs.Run) -> Bool {
        run.inlinePresentationIntent?.contains(.code) == true
    }

    struct Address: Equatable {
        /// Where the address starts and how long it is, in characters of the text.
        let offset: Int
        let length: Int
        let url: URL
    }

    static func addresses(in string: String) -> [Address] {
        guard let detector, !string.isEmpty else { return [] }
        let whole = NSRange(string.startIndex..., in: string)
        return detector.matches(in: string, range: whole).compactMap { match in
            guard let range = Range(match.range, in: string), let url = match.url else { return nil }
            return address(String(string[range]), detected: url, at: string.distance(from: string.startIndex, to: range.lowerBound))
        }
    }

    private static func address(_ found: String, detected: URL, at offset: Int) -> Address? {
        let words = trimmed(found)
        guard !words.isEmpty, let url = url(for: words, detected: detected), schemes.contains(url.scheme?.lowercased() ?? "") else { return nil }
        return Address(offset: offset, length: words.count, url: url)
    }

    private static func url(for words: String, detected: URL) -> URL? {
        let lower = words.lowercased()
        if lower.hasPrefix("http://") || lower.hasPrefix("https://") || lower.hasPrefix("mailto:") { return URL(string: words) }
        if lower.hasPrefix("www.") { return URL(string: "https://" + words) }
        return detected.scheme == "mailto" ? URL(string: "mailto:" + words) : nil
    }

    /// The address without what ends the sentence behind it; a closing bracket stays when its opening one is inside.
    static func trimmed(_ found: String) -> String {
        var words = Substring(found)
        while let last = words.last, trailing.contains(last) {
            if let opener = closers[last], words.filter({ $0 == opener }).count >= words.filter({ $0 == last }).count { break }
            words = words.dropLast()
        }
        return String(words)
    }
}
