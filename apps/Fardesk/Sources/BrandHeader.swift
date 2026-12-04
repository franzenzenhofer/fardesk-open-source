import SwiftUI

/// App symbol, name and one line under it: the top of the login and the onboarding screens.
struct BrandHeader: View {
    let subtitle: String?

    var body: some View {
        VStack(spacing: 12) {
            AppLogoImage()
            Text("Fardesk").font(.largeTitle.bold())
            if let subtitle {
                Text(subtitle)
                    .font(.body)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
        }
    }
}

/// The app icon at 96 points with the Home Screen corners: brand header, lock screen.
struct AppLogoImage: View {
    private let side: CGFloat = 96

    var body: some View {
        Image("AppLogo")
            .resizable()
            .scaledToFit()
            .frame(width: side, height: side)
            .clipShape(.rect(cornerRadius: side * AppIconShape.cornerRatio, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// The app icon is a full square (the system rounds it on the Home Screen); shown inside the app it gets the same corners.
enum AppIconShape {
    static let cornerRatio: CGFloat = 0.2237
}
