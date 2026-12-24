import Darwin

/// How the cost tests compare two pieces of work: by their ratio, never by absolute milliseconds.
enum CostMeasure {
    static let samples = 15

    /// The CPU seconds this thread spent on `work`: time in which other programs had the core does not count.
    static func seconds(_ work: () -> Void) -> Double {
        let began = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
        work()
        return Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - began) / 1e9
    }

    /// The fastest of `samples` runs of each of the two, in seconds. They run in turns: load that comes in the middle of the
    /// test slows both (on 2026-12-22 and 23 it slowed only the second half and failed the gate), and the fastest run is the
    /// least disturbed one. Each measures itself, so it can prepare a sample outside of what counts.
    static func fastest(_ first: (_ sample: Int) -> Double, _ second: (_ sample: Int) -> Double) -> (Double, Double) {
        var best = (Double.infinity, Double.infinity)
        for sample in 0..<samples {
            best.0 = min(best.0, first(sample))
            best.1 = min(best.1, second(sample))
        }
        return best
    }
}
