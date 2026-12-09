import SwiftUI

struct HolidayHeroBannerView: View, Equatable {
    let banner: HolidayHeroBanner
    let onTap: () -> Void

    static let bannerHeight: CGFloat = 188
    private static let maxPixelSize = 1200
    private static let cornerRadius: CGFloat = 14
    private static let overlayPadding: CGFloat = 14
    private static let chevronSize: CGFloat = 28

    @Environment(\.region) private var region
    @Environment(\.colorScheme) private var colorScheme
    @State private var didFailImage = false

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.banner == rhs.banner
    }

    var body: some View {
        Group {
            if !didFailImage {
                bannerButton
                    .padding(.horizontal, Theme.Spacing.l)
                    .padding(.vertical, Theme.Spacing.s)
            }
        }
        .onChange(of: banner.heroImageURL) { _, _ in
            didFailImage = false
        }
    }

    private var bannerButton: some View {
        Button {
            Haptics.selection()
            onTap()
        } label: {
            bannerSurface
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(banner.badgeText), \(banner.title), \(banner.subtitle), \(region.localPrice(banner.offer.pricePerPerson))")
        .accessibilityAddTraits(.isButton)
    }

    private var bannerSurface: some View {
        let shape = RoundedRectangle(cornerRadius: Self.cornerRadius, style: .continuous)
        return ZStack(alignment: .bottomLeading) {
            artworkLayer
            scrimLayer
            bottomOverlay
        }
        .frame(maxWidth: .infinity)
        .frame(height: Self.bannerHeight)
        .clipShape(shape)
        .overlay(shape.stroke(Color.white.opacity(colorScheme == .dark ? 0.22 : 0.14), lineWidth: 0.75))
        .background {
            shape
                .fill(Color.black)
                .shadow(
                    color: Theme.Palette.Highlight.shadow(colorScheme),
                    radius: Theme.Palette.Highlight.shadowRadius,
                    y: Theme.Palette.Highlight.shadowY
                )
        }
        .contentShape(shape)
    }

    private var artworkLayer: some View {
        RemoteImage(
            url: banner.heroImageURL,
            alignment: .center,
            maxPixelSize: Self.maxPixelSize,
            onFailure: { didFailImage = true }
        ) {
            LinearGradient(
                colors: Theme.Palette.Highlight.backgroundColors(colorScheme),
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
        }
        .accessibilityHidden(true)
    }

    private var scrimLayer: some View {
        LinearGradient(
            stops: [
                .init(color: .black.opacity(0.0), location: 0.0),
                .init(color: .black.opacity(0.18), location: 0.30),
                .init(color: .black.opacity(0.62), location: 0.68),
                .init(color: .black.opacity(0.88), location: 1.0),
            ],
            startPoint: .top,
            endPoint: .bottom
        )
        .accessibilityHidden(true)
    }

    private var bottomOverlay: some View {
        HStack(alignment: .bottom, spacing: Theme.Spacing.m) {
            textColumn
            Spacer(minLength: 0)
            chevronBadge
        }
        .padding(Self.overlayPadding)
    }

    private var textColumn: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(banner.badgeText)
                .font(.caption2.weight(.bold))
                .foregroundStyle(Color(red: 1.0, green: 0.76, blue: 0.30))
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(Color(red: 1.0, green: 0.66, blue: 0.14).opacity(0.22), in: Capsule())
            Text(banner.title)
                .font(.headline.weight(.bold))
                .foregroundStyle(Theme.Palette.Highlight.title)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
            Text("\(banner.subtitle) · od \(region.localPrice(banner.offer.pricePerPerson))")
                .font(.caption.weight(.medium))
                .monospacedDigit()
                .foregroundStyle(Theme.Palette.Highlight.secondary)
                .lineLimit(1)
        }
    }

    private var chevronBadge: some View {
        Image(systemName: "chevron.right")
            .font(.caption.weight(.bold))
            .foregroundStyle(Color(red: 1.0, green: 0.76, blue: 0.30))
            .frame(width: Self.chevronSize, height: Self.chevronSize)
            .background(Color.black.opacity(0.50), in: Circle())
            .overlay(Circle().stroke(Color(red: 1.0, green: 0.74, blue: 0.28).opacity(0.45), lineWidth: 0.75))
            .accessibilityHidden(true)
    }
}
