import SwiftUI

struct AppTabBar: View {
    let activeTab: AppTab
    var isHolidaysEnabled: Bool = false
    let onSelect: (AppTab) -> Void

    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    private static let buttonSize: CGFloat = 44
    private static let threeTabSpacing: CGFloat = 24
    private static let threeTabHorizontalPadding: CGFloat = 18
    private static let fourTabSpacing: CGFloat = 18
    private static let fourTabHorizontalPadding: CGFloat = 22

    private var visibleTabs: [AppTab] {
        Self.visibleTabs(isHolidaysEnabled: isHolidaysEnabled)
    }

    static func visibleTabs(isHolidaysEnabled: Bool) -> [AppTab] {
        AppTab.allCases.filter { $0 != .holidays || isHolidaysEnabled }
    }

    private var itemSpacing: CGFloat {
        visibleTabs.count > 3 ? Self.fourTabSpacing : Self.threeTabSpacing
    }

    private var horizontalPadding: CGFloat {
        visibleTabs.count > 3 ? Self.fourTabHorizontalPadding : Self.threeTabHorizontalPadding
    }

    var body: some View {
        HStack(spacing: itemSpacing) {
            ForEach(visibleTabs) { tab in
                tabButton(for: tab)
            }
        }
        .padding(.horizontal, horizontalPadding)
        .padding(.vertical, Theme.Spacing.xs)
        .background { barBackground }
        .overlay { barBorder }
    }

    @ViewBuilder
    private var barBackground: some View {
        if reduceTransparency {
            Capsule()
                .fill(Color(.secondarySystemGroupedBackground))
                .shadow(color: Theme.Palette.shadow, radius: 10, x: 0, y: 4)
        } else {
            Capsule()
                .fill(.ultraThinMaterial)
                .shadow(color: Theme.Palette.shadow, radius: 10, x: 0, y: 4)
        }
    }

    @ViewBuilder
    private var barBorder: some View {
        if reduceTransparency {
            Capsule().stroke(Color.primary.opacity(0.14), lineWidth: 0.75)
        }
    }

    private func tabButton(for tab: AppTab) -> some View {
        Button {
            Haptics.selection()
            onSelect(tab)
        } label: {
            Image(systemName: iconName(for: tab))
                .font(.title3)
                .foregroundColor(activeTab == tab ? .accentColor : .gray)
                .frame(width: Self.buttonSize, height: Self.buttonSize)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(accessibilityLabel(for: tab))
        .accessibilityAddTraits(activeTab == tab ? .isSelected : [])
    }

    private func iconName(for tab: AppTab) -> String {
        switch tab {
        case .map: return "map.fill"
        case .list: return "list.bullet"
        case .holidays: return "beach.umbrella.fill"
        case .profile: return "person.fill"
        }
    }

    private func accessibilityLabel(for tab: AppTab) -> String {
        switch tab {
        case .map: return "Mapa"
        case .list: return "Lista"
        case .holidays: return "Wycieczki"
        case .profile: return "Profil"
        }
    }
}
