/// Singular or plural of a counted noun, written once instead of `count == 1 ? ... : ...` at every text.
public enum Plural {
    /// "job" for 1, "jobs" for every other count; `plural` for a noun that does not just add an "s".
    public static func noun(_ count: Int, _ singular: String, _ plural: String? = nil) -> String {
        count == 1 ? singular : plural ?? singular + "s"
    }

    /// "1 job", "3 jobs", "0 jobs".
    public static func count(_ count: Int, _ singular: String, _ plural: String? = nil) -> String {
        "\(count) \(noun(count, singular, plural))"
    }
}
