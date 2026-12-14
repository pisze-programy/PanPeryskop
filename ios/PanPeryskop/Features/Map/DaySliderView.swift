import SwiftUI

struct DaySliderView: View {
    @ObservedObject var viewModel: MapViewModel

    private static let minDay = MapViewModel.minDayOffset
    private static let maxDay = MapViewModel.maxDayOffset
    private static let minorDivisions = 3

    var body: some View {
        RailSliderView(
            minIndex: Self.minDay,
            maxIndex: Self.maxDay,
            minorDivisions: Self.minorDivisions,
            currentIndex: viewModel.selectedDayOffset,
            label: { DayLabels.pill(offset: $0) },
            onCommit: { offset in
                ProductAnalytics.filterChanged(surface: "map_local", filter: "day_slider", value: "\(offset)")
                viewModel.commitDay(offset)
            }
        )
    }
}
