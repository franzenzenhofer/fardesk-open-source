import FardeskModels

extension ModelChoice {
    /// The choices of the Change model menu: the machine's models without "default" (the menu has its own Default entry).
    public static func choices(from machineModels: [String]) -> [String] {
        machineModels.filter { $0.lowercased() != defaultName }
    }

    /// Which choice the chat runs now. The row holds a full id ("claude-sonnet-5-5") and the machine lists aliases
    /// ("sonnet"), so the alias the id contains is the current one; nil row model = Default. When the id contains
    /// no alias nothing is marked (nil), when it contains several the longest alias wins.
    public static func current(rowModel: String?, among choices: [String]) -> String? {
        guard let rowModel, !rowModel.isEmpty else { return defaultName }
        let id = rowModel.lowercased()
        return choices.filter { id.contains($0.lowercased()) }.max { $0.count < $1.count }
    }

    /// The name in the line that tells the user what the next answer uses.
    public static func shownName(_ model: String?) -> String {
        guard let model, model.lowercased() != defaultName else { return "the default model" }
        return model
    }
}
