import FardeskStore

/// The pairing screens run a pairing through here. `AppModel.pair(link:)` reports its own outcome, also to a second call
/// while a pairing runs, which waits for that pairing (#337; before, the outcome was read from `loginError` and a second
/// call reported "paired" at once).
extension PairingOutcome {
    @MainActor
    static func run(link: String, on model: AppModel) async -> PairingOutcome {
        await model.pair(link: link)
    }
}
