import FardeskModels
import Foundation

/// "Ask the coordinator for a suitable image" (the Image section of a chat's info sheet): the coordinator on the hub
/// makes a fitting square picture for the chat and sets it with its set_session_image tool, on any machine.
public enum ChatImageRequest {
    /// `kin`: the other chats of the machine (the ones of the same family, #242, give the picture its family look).
    public static func prompt(for session: SessionSummary, machineName: String, kin: [SessionSummary] = []) -> String {
        let about = session.summary.trimmingCharacters(in: .whitespacesAndNewlines)
        return base(session, machineName: machineName, about: about, family: familyNote(for: session, kin: kin)) + replaceNote(for: session)
    }

    /// At most this many names of the family go into the prompt.
    static let familyNamesLimit = 4

    /// Chats that belong together look like one family (#242): the family's colour and motif, one detail varied. Empty
    /// for a chat without a family; its picture then only has to differ from the others.
    static func familyNote(for session: SessionSummary, kin: [SessionSummary]) -> String {
        guard let family = session.family else {
            return "in a colour that differs from the other chats' pictures when you know them"
        }
        let look = EmojiPicture.familyLook(family)
        let others = kin.filter { $0.family == family && $0.id != session.id }.map(\.displayTitle).prefix(familyNamesLimit)
        let names = others.isEmpty ? "" : " (the others: \(others.map { "\"\($0)\"" }.joined(separator: ", ")))"
        return """
            in the family look: this chat belongs to one project with other chats\(names). Keep the family motif and \
            colour and vary one detail: background colour \(String(format: "#%06X", look.backgroundHex)), main subject \
            \(look.emoji) (drawn, not the emoji itself), plus one small detail of its own that fits this chat
            """
    }

    /// The user asks for this picture with a tap, so it is theirs: the coordinator says so to the tool. Without it the
    /// computer stores the picture as automatic, and the list (which draws its own default pictures) does not show it.
    private static func replaceNote(for session: SessionSummary) -> String {
        let chosen = session.label.image != nil && session.label.imageSource != .auto
        let why = chosen
            ? "The user chose the current picture of this chat themselves and now asks to replace it."
            : "The user asks for this picture themselves, with a tap in the app."
        return """

        \(why) Therefore call set_session_image with replaceUserChoice true.
        """
    }

    private static func base(_ session: SessionSummary, machineName: String, about: String, family: String) -> String {
        """
        Give the chat "\(session.displayTitle)" (session id \(session.id) on the machine "\(machineName)", folder \
        \(session.cwd)) a suitable image for the list on the phone. What it is about, as far as the app sees it: \
        \(about.isEmpty ? "only its title" : about).
        Make one simple, clear, square picture that fits its topic and reads at 55 points: one subject, flat, strong \
        contrast, no text, no logos or trademarks of others. Make it colourful, never black and white or grey: one \
        strong, clear background colour that fills the whole square to every edge (the list shows the picture in a \
        circle, so keep the subject in the middle), \(family). Draw it yourself (for example an SVG converted to PNG with \
        a tool on this machine) at 512 x 512, under 2 MB. Then call set_session_image with machine "\(machineName)", \
        that session id and the file. Do not change anything else.
        Reply in one short line: what the picture shows.
        """
    }
}

extension AppModel {
    /// The hub, when it answers and runs the coordinator; nil otherwise.
    public var coordinatorForImages: UUID? {
        guard let hub = hubMachineID, coordinatorEnabled, (try? state.machine(id: hub))?.isOnline == true else { return nil }
        return hub
    }

    /// Hands the job to the coordinator; true when the coordinator took it (the image arrives with the next refresh).
    /// From the tap until the image arrives the chat counts as pending, so a second tap sends nothing.
    public func askCoordinatorForImage(_ ref: SessionRef, now: Date = Date()) async -> Bool {
        guard let hub = coordinatorForImages, let machine = try? state.machine(id: ref.machineID),
              let session = machine.sessions.first(where: { $0.id == ref.sessionID }) else { return false }
        let image = session.label.image
        if pendingImageRequests.isPending(ref, currentImage: image, at: now) { return true }
        pendingImageRequests.asked(ref, currentImage: image, at: now)
        let prompt = ChatImageRequest.prompt(for: session, machineName: machine.endpoint.name, kin: machine.sessions)
        let taken = await askCoordinator(prompt, on: hub) != nil
        if !taken { pendingImageRequests.forget(ref) }
        return taken
    }

    /// True while the coordinator is still making this chat's image.
    public func isMakingImage(_ ref: SessionRef, currentImage: String?, now: Date = Date()) -> Bool {
        pendingImageRequests.isPending(ref, currentImage: currentImage, at: now)
    }
}
