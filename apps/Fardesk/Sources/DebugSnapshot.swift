#if DEBUG && os(macOS)
import AppKit
// SCShareableContent is not marked Sendable; Xcode 26.3 refuses to hand it to the main actor without this.
@preconcurrency import ScreenCaptureKit

/// Launch argument `-FardeskSnapshotTo <file.png>` (Debug builds on the Mac only): after the app has settled it
/// writes a picture of its own main window to that file and quits. With `-FardeskDemo YES` and
/// `-FardeskOpenSession <id prefix>` it is how a screen is checked with invented data and without a simulator
/// (the Mac screenshot tool). `-FardeskSnapshotSize <width>x<height>` sets the window size first.
///
/// The picture is the window as the window server shows it, as the key window: taken with ScreenCaptureKit from the
/// app's own shareable content (`SCShareableContent.currentProcess`), which needs no screen recording permission. The
/// window drawing itself into a bitmap (`cacheDisplay`) was the old way and is only the fallback now: it leaves out
/// what the window server composites (Liquid Glass bars, the selected row's look, the colours of the state dots), so
/// the selected chat came out as a black bar with no words and the dots white or black (2026-12-02).
@MainActor
enum DebugSnapshot {
    private static let settle: Duration = .seconds(5)
    /// Wide enough for the list and a chat side by side.
    private static let defaultSize = NSSize(width: 1180, height: 900)

    static func runIfAsked() {
        guard let path = UserDefaults.standard.string(forKey: "FardeskSnapshotTo") else { return }
        Task {
            resizeWindow()
            makeKey()
            try? await Task.sleep(for: settle)
            makeKey()
            // One more beat after the window became key, so the selection and the bars are drawn in their key look.
            try? await Task.sleep(for: .milliseconds(500))
            let file = URL(fileURLWithPath: path)
            var how = "window server"
            var written = await capture(to: file)
            if !written {
                how = "fallback, the window's own drawing"
                written = drawn(to: file)
            }
            FileHandle.standardError.write(Data("snapshot \(written ? "written to" : "FAILED for") \(path) (\(how))\n".utf8))
            NSApp.terminate(nil)
        }
    }

    private static var window: NSWindow? {
        NSApp.windows.first { $0.isVisible && $0.contentView != nil }
    }

    private static func askedSize() -> NSSize {
        let parts = (UserDefaults.standard.string(forKey: "FardeskSnapshotSize") ?? "").split(separator: "x").compactMap { Double($0) }
        return parts.count == 2 ? NSSize(width: parts[0], height: parts[1]) : defaultSize
    }

    private static func resizeWindow() {
        guard let window else { return }
        window.setContentSize(askedSize())
    }

    /// The picture shows the window as the owner sees the window he works in: in front and key.
    private static func makeKey() {
        NSApp.activate()
        window?.makeKeyAndOrderFront(nil)
    }

    /// The window as composited on screen, at the screen's scale.
    private static func capture(to file: URL) async -> Bool {
        guard let window else { return false }
        do {
            let content = try await SCShareableContent.currentProcess
            guard let shared = content.windows.first(where: { $0.windowID == CGWindowID(window.windowNumber) }) else {
                FileHandle.standardError.write(Data("snapshot: the window server does not list window \(window.windowNumber) (\(content.windows.count) listed)\n".utf8))
                return false
            }
            let configuration = SCStreamConfiguration()
            let scale = window.backingScaleFactor
            // The window's own frame: the shareable content of the own process is redacted and may leave it out.
            configuration.width = Int(window.frame.width * scale)
            configuration.height = Int(window.frame.height * scale)
            configuration.ignoreShadowsSingleWindow = true
            configuration.showsCursor = false
            let image = try await SCScreenshotManager.captureImage(
                contentFilter: SCContentFilter(desktopIndependentWindow: shared), configuration: configuration)
            guard let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else { return false }
            // In one piece: the tool takes the file as soon as it is there.
            return (try? png.write(to: file, options: .atomic)) != nil
        } catch {
            FileHandle.standardError.write(Data("snapshot: the window server gave no picture: \(error.localizedDescription)\n".utf8))
            return false
        }
    }

    /// The window drawing itself into a bitmap: no glass and no selection look, kept only for when the capture fails.
    private static func drawn(to file: URL) -> Bool {
        guard let view = window?.contentView?.superview ?? window?.contentView,
              let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return false }
        view.cacheDisplay(in: view.bounds, to: bitmap)
        guard let png = bitmap.representation(using: .png, properties: [:]) else { return false }
        return (try? png.write(to: file, options: .atomic)) != nil
    }
}
#endif
