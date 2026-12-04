import SwiftUI

/// Settings > About > Licences: the code from others that the app carries, each with its licence text. Everything
/// comes from the one resource file `Resources/Licences.json`; a layout test checks that it names every third-party
/// Swift package the app links and all code copied into the repository, each with its own licence text, word for word.
struct LicencesView: View {
    private let entries = LicenceEntry.bundled()

    var body: some View {
        List {
            if let entries {
                ForEach(entries) { entry in
                    Section {
                        LabeledContent("Licence", value: entry.licence)
                        if let use = entry.use { Text(use).font(.body) }
                        Text(entry.text).font(.body).textSelection(.enabled)
                    } header: {
                        Text(entry.title)
                    }
                    .accessibilityIdentifier("licence-\(entry.name.lowercased())")
                }
            } else {
                Text("The licence file is missing from this build.").font(.body)
            }
        }
        .settingsTitle("Licences")
    }
}

/// One entry of `Licences.json`.
struct LicenceEntry: Decodable, Identifiable {
    let name: String
    /// The package identity in `Package.resolved`; nil for what the app does not link as a package (copied code, SQLite).
    let package: String?
    let version: String?
    let use: String?
    let licence: String
    let text: String

    var id: String { name }
    var title: String { [name, version].compactMap(\.self).joined(separator: " ") }

    private struct File: Decodable { let entries: [LicenceEntry] }

    /// The entries of the file in the app bundle; nil when the file is missing or unreadable.
    static func bundled() -> [LicenceEntry]? {
        guard let url = Bundle.main.url(forResource: "Licences", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(File.self, from: data) else { return nil }
        return file.entries
    }
}
