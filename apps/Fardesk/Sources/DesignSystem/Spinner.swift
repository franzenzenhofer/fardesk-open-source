import FardeskStore
import SwiftUI

/// The app's one spinner (chat feel spec 4.1, "never blip"). The only file that may use `ProgressView`; a layout test
/// fails on one anywhere else. The timing is `SpinnerTiming`: invisible for 50 ms, so work that ends at once shows no
/// spinner, then it fades in with `Motion.fade`. It keeps its place while invisible, so nothing moves when it appears.
///
/// This form stands where the content will stand (a placeholder, a status symbol, a button's own icon): it lives as
/// long as the work, is put in and taken out by its parent, and gets the delay only, so the content shows the moment
/// the work ends.
struct Spinner: View {
    var size: ControlSize = .regular
    /// The system form with its words under the spinner.
    var title: String?

    var body: some View {
        Group {
            if let title { ProgressView(title) } else { ProgressView().controlSize(size) }
        }
        .modifier(RevealAfterDelay())
    }
}

/// A spinner with its words beside it (or above them): both appear together after the delay and go with the work.
struct SpinnerLine<Words: View>: View {
    private let size: ControlSize
    private let axis: Axis
    private let spacing: CGFloat
    private let words: Words

    init(size: ControlSize = .small, axis: Axis = .horizontal, spacing: CGFloat = 8, @ViewBuilder words: () -> Words) {
        self.size = size
        self.axis = axis
        self.spacing = spacing
        self.words = words()
    }

    var body: some View {
        let layout = axis == .horizontal ? AnyLayout(HStackLayout(spacing: spacing)) : AnyLayout(VStackLayout(spacing: spacing))
        layout {
            ProgressView().controlSize(size)
            words
        }
        .modifier(RevealAfterDelay())
    }
}

extension SpinnerLine where Words == Text {
    /// The common line: a small spinner and grey words, "Reading ...".
    init(_ text: String, font: Font = .body) {
        self.init { Text(text).font(font).foregroundStyle(.secondary) }
    }
}

/// A spinner beside content that does not wait for it (a button's words): it comes after the delay while `isBusy`
/// holds, and once visible it stays `SpinnerTiming.minimumShown`, so it never flickers off. It takes no room while
/// hidden. What the button does while busy (disabled) follows `isBusy` itself, from the first moment.
struct SpinnerBeside<Content: View>: View {
    private let isBusy: Bool
    private let size: ControlSize
    private let spacing: CGFloat?
    private let edge: HorizontalEdge
    private let content: Content
    @State private var clock = SpinnerClock(timing: .delayAndMinimum)
    @State private var visible = false

    init(isBusy: Bool, size: ControlSize = .regular, spacing: CGFloat? = nil, edge: HorizontalEdge = .leading, @ViewBuilder content: () -> Content) {
        self.isBusy = isBusy
        self.size = size
        self.spacing = spacing
        self.edge = edge
        self.content = content()
    }

    var body: some View {
        HStack(spacing: spacing) {
            if edge == .leading { indicator }
            content
            if edge == .trailing { indicator }
        }
        .task(id: isBusy) {
            if isBusy { clock.begin(at: SpinnerTiming.now) } else { clock.end(at: SpinnerTiming.now) }
            await clock.follow { visible = $0 }
        }
    }

    @ViewBuilder private var indicator: some View {
        if visible { ProgressView().controlSize(size).transition(.opacity) }
    }
}

/// Invisible from the moment the view appears until the delay is over, then a fade in. A spinner that is already
/// visible stays so when a lazy list scrolls it away and back.
private struct RevealAfterDelay: ViewModifier {
    @State private var visible = false

    func body(content: Content) -> some View {
        content
            .opacity(visible ? 1 : 0)
            .task {
                guard !visible else { return }
                var clock = SpinnerClock(timing: .delayOnly)
                clock.begin(at: SpinnerTiming.now)
                await clock.follow { visible = $0 }
            }
    }
}

extension SpinnerTiming {
    /// The steady clock the app's spinners count on: seconds since the device started.
    static var now: TimeInterval { ProcessInfo.processInfo.systemUptime }
}

extension SpinnerClock {
    /// Tells `show` whether the spinner is on screen now and again at every change the timing announces, each change
    /// with the fade preset, until nothing more is due or the view goes away.
    @MainActor func follow(_ show: (Bool) -> Void) async {
        while !Task.isCancelled {
            let decision = decision(at: SpinnerTiming.now)
            withAnimation(Motion.fade) { show(decision.isVisible) }
            guard let next = decision.nextChange else { return }
            try? await Task.sleep(for: .seconds(max(0, next - SpinnerTiming.now)))
        }
    }
}
