import FardeskStore
import SwiftUI

extension Binding {
    /// True while the optional has a value; a dialog or sheet that closes sets it to nil. The one adapter from an
    /// optional to `isPresented`.
    func isPresent<Wrapped: Sendable>() -> Binding<Bool> where Value == Wrapped? {
        Binding<Bool>(get: { wrappedValue != nil }, set: { if !$0 { wrappedValue = nil } })
    }
}

extension Binding where Value == BusyRun {
    /// Marks the run busy at once, then awaits `work`; a second start while it runs does nothing (`BusyRun`).
    @MainActor
    func run(_ work: @escaping @MainActor () async -> Void) {
        guard wrappedValue.begin() else { return }
        Task {
            await work()
            wrappedValue.end()
        }
    }
}

extension Binding {
    /// The row `id` leaves the list at once, `call` asks the computer, and on a refusal the row comes back with
    /// `refusal` as the list's line (`OptimisticRemoval`; nil when the model says it). Every change moves with
    /// `Motion.state`. `afterwards` runs with the answer once the row is back or gone for good. Returns at once; false
    /// when the row had already left.
    @MainActor
    @discardableResult
    func remove<ID: Hashable & Sendable>(
        _ id: ID, refusal: String?, _ call: @escaping @MainActor () async -> Bool,
        afterwards: (@MainActor (Bool) async -> Void)? = nil
    ) -> Bool where Value == OptimisticRemoval<ID> {
        var began = false
        withAnimation(Motion.state) { began = wrappedValue.begin(id) }
        guard began else { return false }
        Task {
            let done = await call()
            withAnimation(Motion.state) { wrappedValue.finish(id, done: done, refusal: refusal) }
            await afterwards?(done)
        }
        return true
    }
}
