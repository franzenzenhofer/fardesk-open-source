import Foundation
@testable import FardeskStore
import Testing

/// The working line's dots pulse in a wave (chat feel spec 5.3): steps of 0.15 s, a loop of 1.5 s, opacity 40 % to
/// 100 % together with the size.
struct WaveLoopTests {
    private let wave = WaveLoop.workingDots

    @Test func threeDotsStepsOfAFifteenthAndALoopOfOneAndAHalfSeconds() {
        #expect(wave.dots == 3)
        #expect(wave.step == 0.15)
        #expect(abs(wave.loop - 1.5) < 1e-9)
    }

    /// (dot, seconds into the loop, level): each dot rises two steps, falls two, two steps after the one before.
    @Test(arguments: [
        (0, 0.0, 0.0), (0, 0.15, 0.5), (0, 0.3, 1.0), (0, 0.45, 0.5), (0, 0.6, 0.0), (0, 1.0, 0.0),
        (1, 0.0, 0.0), (1, 0.3, 0.0), (1, 0.45, 0.5), (1, 0.6, 1.0), (1, 0.9, 0.0),
        (2, 0.6, 0.0), (2, 0.9, 1.0), (2, 1.2, 0.0), (2, 1.35, 0.0),
        // The next loop and a time before the clock's zero behave the same.
        (0, 1.8, 1.0), (2, 2.4, 1.0), (0, -1.2, 1.0),
    ])
    func eachDotRisesAndFallsInTurn(dot: Int, time: TimeInterval, level: Double) {
        #expect(abs(wave.level(of: dot, at: time) - level) < 1e-9, "dot \(dot) at \(time) s")
    }

    @Test func allDotsRestForTheLastTwoSteps() {
        for time in stride(from: 1.2, to: 1.5, by: 0.01) {
            for dot in 0..<wave.dots { #expect(wave.level(of: dot, at: time) < 1e-9) }
        }
    }

    @Test func theWaveNeverSnaps() {
        // 120 frames a second over two loops: no dot moves more than a small share between two frames.
        let frame = 1.0 / 120
        for dot in 0..<wave.dots {
            var previous = wave.level(of: dot, at: 0)
            for index in 1...360 {
                let now = wave.level(of: dot, at: Double(index) * frame)
                #expect(abs(now - previous) < 0.08, "dot \(dot) at frame \(index)")
                previous = now
            }
        }
    }

    @Test func opacityAndSizeMoveTogetherFromRestToFull() {
        #expect(abs(wave.opacity(of: 0, at: 0) - 0.4) < 1e-9)
        #expect(abs(wave.opacity(of: 0, at: 0.3) - 1) < 1e-9)
        #expect(abs(wave.scale(of: 0, at: 0) - WaveLoop.restingScale) < 1e-9)
        #expect(abs(wave.scale(of: 0, at: 0.3) - 1) < 1e-9)
        for time in stride(from: 0.0, to: 1.5, by: 0.05) {
            let opacity = (wave.opacity(of: 1, at: time) - 0.4) / 0.6
            let scale = (wave.scale(of: 1, at: time) - WaveLoop.restingScale) / (1 - WaveLoop.restingScale)
            #expect(abs(opacity - scale) < 1e-9, "both follow one level at \(time) s")
        }
    }
}
