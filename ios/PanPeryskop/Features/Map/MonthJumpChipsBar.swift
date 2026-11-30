import SwiftUI

struct DayMonthChip: Identifiable, Equatable {
    let id: String
    let title: String
}

struct MonthJumpChipsBar: View {
    let months: [DayMonthChip]
    let activeMonthId: String?
    let onSelect: (String) -> Void

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Theme.Spacing.s) {
                    ForEach(months) { month in
                        Chip(label: month.title, isSelected: activeMonthId == month.id) {
                            onSelect(month.id)
                        }
                        .id(month.id)
                    }
                }
                .padding(.horizontal, Theme.Spacing.l)
                .padding(.vertical, Theme.Spacing.s)
            }
            .onChange(of: activeMonthId) { _, nextId in
                scrollToChip(nextId, with: proxy)
            }
        }
        .background(Color(.systemGroupedBackground))
    }

    private func scrollToChip(_ monthId: String?, with proxy: ScrollViewProxy) {
        guard let monthId else { return }
        withAnimation(AppConstants.springSnappy) {
            proxy.scrollTo(monthId, anchor: .center)
        }
    }
}
