import FardeskModels
import FardeskStore
import SwiftUI

enum VoiceSettings {
    /// Off unless the person switches it on. The key was renamed from "voice.readAloud" on 2026-11-25 (owner: "default is
    /// read replies aloud is off"), so a value switched on earlier starts off again after the update.
    static let readAloudKey = "voice.readAloud.v2"
    static let handsFreeKey = "voice.handsFree"
}

/// The voice switches, in one place: Settings > Voice (round 9, one place per setting; the session menu had a second copy).
/// Hands-free needs dictation, which is iPhone and iPad only, and listens only after a reply was read aloud.
struct ReadAloudRow: View {
    @AppStorage(VoiceSettings.readAloudKey) private var readAloud = false
    @AppStorage(VoiceSettings.handsFreeKey) private var handsFree = false

    var body: some View {
        Toggle("Read replies aloud", isOn: $readAloud)
        #if os(iOS)
        Toggle("Hands-free", isOn: $handsFree).disabled(!readAloud)
        #endif
    }
}

/// Speaks every new assistant reply of the open session while Read Aloud is on. Old history is never read:
/// only rows newer than the moment the session opened or the toggle went on.
private struct ReadsAloud: ViewModifier {
    let box: FeedBox
    let status: SessionStatus
    @AppStorage(VoiceSettings.readAloudKey) private var readAloud = false
    @AppStorage(VoiceSettings.handsFreeKey) private var handsFree = false
    @Environment(VoiceReader.self) private var reader
    @State private var since = Date()
    @State private var spoken = Set<String>()

    func body(content: Content) -> some View {
        content
            .onChange(of: readAloud ? box.feed.activities.last : nil) { speakNew() }
            .onChange(of: readAloud) { _, isOn in
                since = Date()
                if !isOn { reader.stop() }
            }
            .onChange(of: reader.isSpeaking) { reader.listenIfReady(status: status) }
            .onChange(of: status) { reader.listenIfReady(status: status) }
            .onAppear { since = Date() }
            .onDisappear { reader.stop() }
    }

    private func speakNew() {
        guard readAloud else { return }
        let replies = VoiceReplies.toSpeak(in: box.feed.activities, since: since, spoken: spoken)
        spoken.formUnion(replies.map(\.id))
        reader.speak(replies, handsFree: handsFree)
    }
}

extension View {
    func readsAloud(box: FeedBox, status: SessionStatus) -> some View {
        modifier(ReadsAloud(box: box, status: status))
    }
}
