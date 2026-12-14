import SwiftUI

struct TripsDaySliderView: View {
    @ObservedObject var viewModel: TripsViewModel

    private static let minDay = TripsViewModel.minDayOffset
    private static let maxDay = TripsViewModel.maxDayOffset
    private static let minorDivisions = 3

    var body: some View {
        RailSliderView(
            minIndex: Self.minDay,
            maxIndex: Self.maxDay,
            minorDivisions: Self.minorDivisions,
            currentIndex: viewModel.selectedDayOffset,
            label: { viewModel.dayLabel(offset: $0) },
            onCommit: { offset in
                ProductAnalytics.filterChanged(surface: "map_europe", filter: "day_slider", value: "\(offset)")
                viewModel.commitDay(offset)
            }
        )
    }
}
