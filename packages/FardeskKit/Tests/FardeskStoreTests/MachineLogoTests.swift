import FardeskModels
import FardeskStore
import Testing

/// Owner, 2026-12-03: the chip shows the computer's system as a logo in place of the dot, in the dot's state colour: a
/// Mac the Apple logo, a Linux machine its distribution's logo (Ubuntu, Arch, Fedora ...), else the Linux penguin.
struct MachineLogoTests {
    @Test func aMacShowsTheAppleLogo() {
        #expect(MachineLogo(os: .macos, distro: nil) == .apple)
    }

    @Test func aLinuxMachineShowsItsDistributionAndAnUnknownOneThePenguin() {
        #expect(MachineLogo(os: .linux, distro: "ubuntu") == .asset("os-ubuntu"))
        #expect(MachineLogo(os: .linux, distro: "arch") == .asset("os-archlinux"))
        #expect(MachineLogo(os: .linux, distro: "fedora") == .asset("os-fedora"))
        #expect(MachineLogo(os: .linux, distro: "opensuse-tumbleweed") == .asset("os-opensuse"))
        #expect(MachineLogo(os: .linux, distro: "pop") == .asset("os-popos"))
        #expect(MachineLogo(os: .linux, distro: "rhel") == .asset("os-redhat"))
        #expect(MachineLogo(os: .linux, distro: "somethingnew") == .asset("os-linux"))
        #expect(MachineLogo(os: .linux, distro: nil) == .asset("os-linux"))
    }

    @Test func windowsShowsItsLogoAndAnUnknownSystemAPlainComputer() {
        #expect(MachineLogo(os: .windows, distro: nil) == .asset("os-windows"))
        #expect(MachineLogo(os: nil, distro: nil) == .computer)
        #expect(MachineLogo(os: .unknown, distro: nil) == .computer)
    }
}
