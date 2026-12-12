/// Tailscale is mandatory: all transport security is Tailscale (WireGuard), Fardesk adds no TLS. The words below are the
/// only place that says so; the iPhone pairing screen, the Mac pairing view, the CLI, the connectivity banner, the reason
/// sheet and `AppModel.pair(link:)` all use them, each naming the device it runs on (#343).
public enum TailscaleRequirement {
    /// "Tailscale is off on this Mac": the start of every sentence about it.
    public static func offHere(on device: PairingDevice) -> String {
        "Tailscale is off on this \(device.noun)"
    }

    /// Shown instead of the scanner (and as the refusal of a pairing attempt) when this device has no tailnet address.
    public static func offMessage(on device: PairingDevice) -> String {
        "\(offHere(on: device)), and Fardesk needs it. Open the Tailscale app, turn it on and come back."
    }

    /// `offMessage(on:)` for the device this app runs on.
    public static var offMessage: String { offMessage(on: .current) }

    /// The one line above the scanner while Tailscale is on.
    public static let onLine = "Connected to Tailscale"

    /// The state line of a pairing screen while it is off.
    public static let offLine = "Tailscale is off"

    /// The instruction under the scanner.
    public static let scanInstruction = "On your computer run `fardeskd pair`, then point the camera at the code."

    /// The other way to pair, named wherever the app says "pair again" (#96): a device that is still paired shows the
    /// code of the hub or machine on its own screen, so a headless server never has to print it.
    public static let pairAnotherDeviceHint = "Or, on a device that is still paired, open Settings > Machines > Pair another device."

    /// The refusal when a photo holds no pairing code.
    public static let noCodeInPhoto = "No pairing code found in the photo. Hold the phone closer and try again."
}

extension AppModel {
    /// Whether this device is on Tailscale right now (the same check `pair(link:)` uses): the pairing screens read it to
    /// show the scanner or the way to turn Tailscale on.
    public var isOnTailscale: Bool { configuration.tailscaleIsOn() }
}
