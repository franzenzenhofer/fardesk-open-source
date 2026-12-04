import FardeskModels
import FardeskStore
import SwiftUI

/// The scroll anchor of one machine's section in the session list.
enum MachineAnchor {
    static func id(_ machineID: UUID) -> String { "machine-section-\(machineID.uuidString)" }
}

/// The table of contents at the top of the session list: one chip per machine, in section order, in one line that
/// scrolls sideways (owner, 2026-12-03: "make this a scrollable to the right one line again"). Each chip shows its
/// computer's system as a logo in the status colour (`MachineLogo`). A tap on a chip jumps to the computer's section;
/// an offline computer's header says why there.
struct MachineTableOfContents: View {
    let machines: [MachineState]
    let jump: (UUID) -> Void

    var body: some View {
        let now = Date()
        let chips = machines.map { MachineChip(machine: $0, now: now) }
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(chips) { chip in
                    Button { jump(chip.id) } label: { TocChip(chip: chip) }
                        .buttonStyle(.fardeskChip)
                        .accessibilityLabel(chip.accessibilityLabel)
                        .accessibilityIdentifier("toc-chip-\(chip.name)")
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 4)
        }
        .accessibilityIdentifier("toc-chip-row")
        .listRowInsets(EdgeInsets())
        .listRowBackground(Color.clear)
        .selectionDisabled()
    }
}

/// Logo, name and "N live". The logo stands where the status dot stood and carries its colour: green online, grey
/// offline.
private struct TocChip: View {
    let chip: MachineChip

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            MachineLogoImage(logo: chip.logo)
                .foregroundStyle(chip.isOnline ? StateColor.ok : StateColor.inactive)
            Text(chip.name).font(.subheadline.weight(.semibold)).lineLimit(1)
            if let live = chip.liveText { Text(live).font(.subheadline).foregroundStyle(.secondary).lineLimit(1) }
        }
        .foregroundStyle(.primary)
    }
}

/// A computer's system logo at chip size, a template image tinted by its container. In a row aligned on the first
/// text baseline its middle stands on the middle of the capitals of the subheadline text next to it (owner,
/// 2026-12-03: the logos stand in line with the text).
struct MachineLogoImage: View {
    let logo: MachineLogo
    @ScaledMetric(relativeTo: .subheadline) private var side: CGFloat = 14

    var body: some View {
        image
            .resizable()
            .scaledToFit()
            .frame(width: side, height: side)
            .alignmentGuide(.firstTextBaseline) { d in d[VerticalAlignment.center] + Self.subheadlineCapHeight / 2 }
            .accessibilityHidden(true)
    }

    /// Cap height of the system's subheadline font at the current text size.
    private static var subheadlineCapHeight: CGFloat {
        #if os(macOS)
        NSFont.preferredFont(forTextStyle: .subheadline).capHeight
        #else
        UIFont.preferredFont(forTextStyle: .subheadline).capHeight
        #endif
    }

    private var image: Image {
        switch logo {
        case .apple: Image(systemName: "apple.logo")
        case let .asset(name): Image(name).renderingMode(.template)
        case .computer: Image(systemName: "desktopcomputer")
        }
    }
}
