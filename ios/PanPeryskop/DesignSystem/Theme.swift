import SwiftUI

/// Design tokens — the single source of truth for spacing, radii and semantic
/// colors. Views must not hardcode these values.
enum Theme {
    /// 4-pt spacing scale.
    enum Spacing {
        static let xs: CGFloat = 4
        static let s: CGFloat = 8
        static let m: CGFloat = 12
        static let l: CGFloat = 16
        static let xl: CGFloat = 24
        static let xxl: CGFloat = 32
        static let section: CGFloat = 28
    }

    enum Typo {
        static let sectionTitle = Font.headline.weight(.bold)
        static let sectionLabel = Font.caption.weight(.semibold)
    }

    enum Radius {
        static let chip: CGFloat = 8
        static let card: CGFloat = 12
        static let sheet: CGFloat = 16
    }

    enum Palette {
        /// Neutral badge/tag text — adapts to the color scheme.
        static func neutral(_ scheme: ColorScheme) -> Color {
            scheme == .dark
                ? Color(red: 0.75, green: 0.76, blue: 0.78)
                : Color(red: 0.35, green: 0.36, blue: 0.38)
        }

        static let surface = Color(.systemGray6)
        static let surfaceRaised = Color(.systemGray5)
        static let hairline = Color.white.opacity(0.2)
        static let shadow = Color.black.opacity(0.15)

        /// Viator colours (green star, mint badge).
        static let partnerGreen = Color(red: 0.23, green: 0.70, blue: 0.49)
        static let partnerMintText = Color(red: 0.05, green: 0.36, blue: 0.23)

        static func partnerMint(_ scheme: ColorScheme) -> Color {
            scheme == .dark
                ? Color(red: 0.09, green: 0.18, blue: 0.14)
                : Color(red: 0.85, green: 0.94, blue: 0.88)
        }

        /// Flight price bands in the month calendar: cheap, average, dear.
        static func priceLow(_ scheme: ColorScheme) -> Color {
            scheme == .dark
                ? Color(red: 0.29, green: 0.87, blue: 0.50)
                : Color(red: 0.08, green: 0.50, blue: 0.24)
        }

        static func priceMid(_ scheme: ColorScheme) -> Color {
            scheme == .dark
                ? Color(red: 0.98, green: 0.75, blue: 0.14)
                : Color(red: 0.71, green: 0.33, blue: 0.04)
        }

        static func priceHigh(_ scheme: ColorScheme) -> Color {
            scheme == .dark
                ? Color(red: 0.97, green: 0.44, blue: 0.44)
                : Color(red: 0.73, green: 0.11, blue: 0.11)
        }

        struct SignalBadgeStyle: Sendable {
            let foreground: Color
            let fill: Color
            let stroke: Color
        }

        enum Highlight {
            static let title = Color.white.opacity(0.96)
            static let secondary = Color.white.opacity(0.72)
            static let chevron = Color.white.opacity(0.45)
            static let shadowRadius: CGFloat = 8
            static let shadowY: CGFloat = 3

            static func backgroundColors(_ scheme: ColorScheme) -> [Color] {
                scheme == .dark
                    ? [Color(red: 0.16, green: 0.18, blue: 0.22), Color(red: 0.13, green: 0.14, blue: 0.18)]
                    : [Color(red: 0.11, green: 0.12, blue: 0.14), Color(red: 0.15, green: 0.16, blue: 0.19)]
            }

            static func accentWash(_ scheme: ColorScheme) -> Color? {
                scheme == .dark ? Color.accentColor.opacity(0.08) : nil
            }

            static func stroke(_ scheme: ColorScheme) -> Color {
                scheme == .dark ? Color.white.opacity(0.20) : Color.white.opacity(0.10)
            }

            static func strokeWidth(_ scheme: ColorScheme) -> CGFloat {
                scheme == .dark ? 1 : 0.5
            }

            static func shadow(_ scheme: ColorScheme) -> Color {
                scheme == .dark ? Color.black.opacity(0.30) : Color.black.opacity(0.14)
            }
        }

        static func signalBadge(
            _ badge: EventSignalBadge,
            scheme: ColorScheme,
            onInvertedSurface: Bool = true
        ) -> SignalBadgeStyle {
            if onInvertedSurface || scheme == .dark {
                return invertedSignalBadge(badge)
            }
            return lightSignalBadge(badge)
        }

        private static func invertedSignalBadge(_ badge: EventSignalBadge) -> SignalBadgeStyle {
            switch badge {
            case .popular:
                return SignalBadgeStyle(
                    foreground: Color(red: 1.0, green: 0.72, blue: 0.30),
                    fill: Color(red: 1.0, green: 0.62, blue: 0.12).opacity(0.18),
                    stroke: Color(red: 1.0, green: 0.68, blue: 0.22).opacity(0.34)
                )
            case .featured:
                return SignalBadgeStyle(
                    foreground: Color(red: 0.84, green: 0.87, blue: 1.0),
                    fill: Color(red: 0.58, green: 0.64, blue: 0.98).opacity(0.18),
                    stroke: Color(red: 0.72, green: 0.77, blue: 1.0).opacity(0.32)
                )
            case .new:
                return SignalBadgeStyle(
                    foreground: Color(red: 0.68, green: 0.88, blue: 1.0),
                    fill: Color(red: 0.39, green: 0.72, blue: 1.0).opacity(0.16),
                    stroke: Color(red: 0.56, green: 0.82, blue: 1.0).opacity(0.30)
                )
            }
        }

        private static func lightSignalBadge(_ badge: EventSignalBadge) -> SignalBadgeStyle {
            switch badge {
            case .popular:
                return SignalBadgeStyle(
                    foreground: Color(red: 0.64, green: 0.28, blue: 0.02),
                    fill: Color(red: 0.96, green: 0.56, blue: 0.08).opacity(0.14),
                    stroke: Color(red: 0.85, green: 0.45, blue: 0.04).opacity(0.26)
                )
            case .featured:
                return SignalBadgeStyle(
                    foreground: Color(red: 0.24, green: 0.28, blue: 0.64),
                    fill: Color(red: 0.35, green: 0.40, blue: 0.85).opacity(0.12),
                    stroke: Color(red: 0.35, green: 0.40, blue: 0.85).opacity(0.24)
                )
            case .new:
                return SignalBadgeStyle(
                    foreground: Color(red: 0.04, green: 0.36, blue: 0.64),
                    fill: Color(red: 0.08, green: 0.54, blue: 0.90).opacity(0.12),
                    stroke: Color(red: 0.08, green: 0.54, blue: 0.90).opacity(0.24)
                )
            }
        }
    }
}
