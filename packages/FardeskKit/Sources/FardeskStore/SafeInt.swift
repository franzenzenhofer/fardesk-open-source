/// Converts a number from the daemon (JSON numbers are Doubles) to an Int without trapping: `Int(Double)` crashes
/// on NaN, infinity and anything past Int's range.
public enum SafeInt {
    public static func clamped(_ value: Double) -> Int {
        guard !value.isNaN else { return 0 }
        guard value > Double(Int.min) else { return Int.min }
        guard value < Double(Int.max) else { return Int.max }
        return Int(value)
    }
}
