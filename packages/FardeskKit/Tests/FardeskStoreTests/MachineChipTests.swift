import FardeskClient
import FardeskFixtures
import FardeskModels
import FardeskStore
import Foundation
import Testing

/// The chip row at the top of the list: one chip per computer, in one line that scrolls sideways (owner, 2026-12-03).
struct MachineChipTests {
    /// A List cannot scroll to a section header: a tap on the chip of a computer without rows did nothing (simulator,
    /// 2026-12-03). Its jump goes to the last row before its section, at the top, so its header follows right below.
    @Test func aJumpToAComputerWithoutRowsLandsOnTheLastRowBeforeIt() {
        let a = UUID(), b = UUID(), c = UUID(), d = UUID()
        let sections = [ChipJump.Section(id: a, rows: ["top-1", "top-2"]), ChipJump.Section(id: b, rows: []),
                        ChipJump.Section(id: c, rows: ["mid-1"]), ChipJump.Section(id: d, rows: [])]
        #expect(ChipJump.target(for: c, in: sections) == .row("mid-1", atTop: false))
        #expect(ChipJump.target(for: b, in: sections) == .row("top-2", atTop: true))
        #expect(ChipJump.target(for: d, in: sections) == .row("mid-1", atTop: true))
        #expect(ChipJump.target(for: a, in: [ChipJump.Section(id: a, rows: [])]) == .header)
    }

    @Test func aChipSaysItsComputerAndWhatGoesOnOrThatItIsOffline() throws {
        let now = Date()
        var studio = MachineState(endpoint: Fixtures.endpoint("Studio"))
        let chats = try (1...2).map { try Fixtures.session("working", overriding: ["id": "chat-\($0)"]) }
        studio.apply(.hello(machine: try Fixtures.machine(), sessions: chats))
        let chip = MachineChip(machine: studio, now: now)
        #expect(chip.isOnline && chip.liveText == "2 live")
        #expect(chip.accessibilityLabel == "\(studio.shownName), 2 live")
        // Two missed answers: offline. The chip says the header's word; the reason stands under the header it jumps to.
        studio.markFailed(by: FardeskAPIError.transport(URLError(.timedOut)), now: now)
        studio.markFailed(by: FardeskAPIError.transport(URLError(.timedOut)), now: now)
        let grey = MachineChip(machine: studio, now: now)
        #expect(!grey.isOnline && grey.liveText == nil)
        #expect(grey.accessibilityLabel == "\(studio.shownName), Offline")
    }
}
