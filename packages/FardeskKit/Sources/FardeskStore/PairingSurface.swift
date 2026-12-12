/// The kinds of device that pair, and what each one pairs with (ticket #103).
public enum PairingDevice: Sendable, CaseIterable {
    /// iPhone and iPad: they have a camera.
    case phone
    /// The Mac app: no scanner.
    case mac
    /// The `fardesk` command line tool: it pairs with the pasted link.
    case computer

    /// The device this app runs on. The command line tool names `.computer` itself: it runs on a Mac too.
    #if os(macOS)
    public static let current = PairingDevice.mac
    #else
    public static let current = PairingDevice.phone
    #endif

    /// The word the texts use for it: "this phone", "this Mac", "this computer".
    public var noun: String {
        switch self {
        case .phone: "phone"
        case .mac: "Mac"
        case .computer: "computer"
        }
    }
}

/// What a pairing entry point shows. Every way in (the first screen, "Add machine" in Settings, "Pair again" in the
/// reason sheet) asks this one place, so a phone never gets a second, different pairing screen.
public enum PairingSurface: Sendable, Equatable {
    /// The camera scanner with its photo fallback: the same screen as onboarding.
    case scanner
    /// The pasted link: only where there is no camera.
    case pastedLink

    public static func surface(on device: PairingDevice) -> PairingSurface {
        switch device {
        case .phone: .scanner
        case .mac, .computer: .pastedLink
        }
    }

    public static let current = surface(on: .current)
}
