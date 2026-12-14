import SwiftUI

private struct ScreenTracking: ViewModifier {
    let name: String
    let isActive: Bool

    func body(content: Content) -> some View {
        content
            .onAppear(perform: trackIfActive)
            .onChange(of: isActive) { _, active in
                guard active else { return }
                ProductAnalytics.screen(name)
            }
            .onChange(of: name) { _, newName in
                guard isActive else { return }
                ProductAnalytics.screen(newName)
            }
    }

    private func trackIfActive() {
        guard isActive else { return }
        ProductAnalytics.screen(name)
    }
}

extension View {
    func trackScreen(_ name: String, isActive: Bool = true) -> some View {
        modifier(ScreenTracking(name: name, isActive: isActive))
    }
}
