struct ScreenTracker {
    private(set) var lastScreen: String?

    mutating func shouldTrack(_ name: String, force: Bool = false) -> Bool {
        guard let clean = AnalyticsPayload.sanitize(name) else { return false }
        guard force || lastScreen != clean else { return false }
        lastScreen = clean
        return true
    }
}
