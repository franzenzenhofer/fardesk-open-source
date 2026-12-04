import FardeskStore

/// What one pairing attempt came to, read once the attempt is over. Every failure path of `AppModel.pair(link:)` sets
/// `loginError` and every success path clears it, so the error text after the call is the result. (Follow-up: a
/// `pair(link:)` that returns this itself, in FardeskStore.)
enum PairingOutcome: Equatable {
    case paired
    case failed(String)

    var failure: String? {
        if case .failed(let text) = self { text } else { nil }
    }

    @MainActor
    static func run(link: String, on model: AppModel) async -> PairingOutcome {
        await model.pair(link: link)
        guard let error = model.loginError else { return .paired }
        return .failed(error)
    }
}
