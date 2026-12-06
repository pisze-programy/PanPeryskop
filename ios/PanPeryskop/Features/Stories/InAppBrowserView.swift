import SwiftUI
import WebKit

// Restrict in-app hosts to keep App Store "Unrestricted Web Access = No" accurate.
enum AllowedWebDomains {
    static let registrableDomains: Set<String> = [
        "kupbilecik.pl", "goingapp.pl",
        "helios.pl", "cinema-city.pl", "multikino.pl",
        "meetup.com", "getyourguide.com", "maratonypolskie.pl",
        "lu.ma", "luma.com",
        "ebilet.pl", "tradedoubler.com",
        "eventim.pl", "awin1.com",
        "mtp.pl", "facebook.com", "fb.me",
        "booking.com", "airbnb.com", "espn.com",
        "viator.com",
        "ticketmaster.pl", "ra.co",
    ]

    static func isAllowed(_ host: String) -> Bool {
        let host = host.lowercased()
        return registrableDomains.contains { host == $0 || host.hasSuffix("." + $0) }
    }
}

private enum AffiliateRedirect {
    private static let redirectDomains: Set<String> = [
        "pdt.tradedoubler.com",
        "awin1.com",
    ]
    private static let targetQueryKeys: Set<String> = ["url", "ued"]

    static func isRedirect(_ url: URL) -> Bool {
        guard let host = url.host?.lowercased() else { return false }
        return redirectDomains.contains { host == $0 || host.hasSuffix("." + $0) }
    }

    static func isDestination(_ url: URL?) -> Bool {
        guard let url, let scheme = url.scheme?.lowercased() else { return false }
        guard scheme == "http" || scheme == "https" else { return false }
        return !isRedirect(url)
    }

    static func displayLabel(current: URL?, fallback: URL) -> String {
        let active = current ?? fallback
        if isRedirect(active) {
            return unwrappedHost(from: active) ?? unwrappedHost(from: fallback) ?? "Przekierowanie…"
        }
        return strippedHost(of: active) ?? "Ładowanie…"
    }

    static func externalOpenURL(current: URL?, fallback: URL, hasPainted: Bool) -> URL {
        guard let current else { return fallback }
        // Keep the original GET tracking link if Safari opens during a transient POST hop.
        if !hasPainted, isRedirect(current) {
            return fallback
        }
        return current
    }

    private static func unwrappedHost(from url: URL) -> String? {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        guard let raw = items.first(where: { targetQueryKeys.contains($0.name.lowercased()) })?.value else {
            return nil
        }
        return parseWebHost(raw) ?? raw.removingPercentEncoding.flatMap(parseWebHost)
    }

    private static func parseWebHost(_ raw: String) -> String? {
        guard let target = URL(string: raw),
              let scheme = target.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              !isRedirect(target) else {
            return nil
        }
        return strippedHost(of: target)
    }

    private static func strippedHost(of url: URL) -> String? {
        guard let host = url.host?.lowercased(), !host.isEmpty else { return nil }
        if host.hasPrefix("www.") {
            return String(host.dropFirst(4))
        }
        return host
    }
}

struct InAppBrowserView: View {
    let url: URL
    var bottomInset: CGFloat = 0
    var allowAnyHost: Bool = false
    var onClose: () -> Void = {}

    @StateObject private var model = BrowserModel()

    private static let progressBarHeight: CGFloat = 2
    private static let minVisibleProgress: Double = 0.08
    private static let escapeHorizontalPadding: CGFloat = 14
    private static let escapeVerticalPadding: CGFloat = 7
    private static let escapeStrokeOpacity: Double = 0.12
    private static let overlayTransitionSeconds: Double = 0.2

    var body: some View {
        VStack(spacing: 0) {
            webContainer
            Divider()
            toolbar
        }
        .background(Color(.systemBackground))
        .onAppear {
            model.syncStallTimer()
            MetaSignals.outbound(url: url)
            ProductAnalytics.outbound(url: url)
        }
        .onDisappear {
            model.cancelStallTimer()
        }
    }

    private var webContainer: some View {
        BrowserWebView(url: url, model: model, allowAnyHost: allowAnyHost, onClose: onClose)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .overlay { loadingOverlay }
            .overlay(alignment: .bottom) { floatingStallOverlay }
            .overlay(alignment: .top) { topProgressBar }
            .overlay { failureOverlay }
            .animation(.easeInOut(duration: Self.overlayTransitionSeconds), value: model.hasPaintedDestination)
            .animation(.easeInOut(duration: Self.overlayTransitionSeconds), value: model.isStalled)
    }

    @ViewBuilder
    private var topProgressBar: some View {
        if model.showsProgressBar {
            GeometryReader { proxy in
                Rectangle()
                    .fill(Color.accentColor)
                    .frame(
                        width: proxy.size.width * max(Self.minVisibleProgress, model.estimatedProgress),
                        height: Self.progressBarHeight
                    )
                    .animation(.easeOut(duration: 0.18), value: model.estimatedProgress)
            }
            .frame(height: Self.progressBarHeight)
            .allowsHitTesting(false)
        }
    }

    @ViewBuilder
    private var loadingOverlay: some View {
        if !model.hasPaintedDestination && !model.loadFailed {
            VStack(spacing: Theme.Spacing.m) {
                ProgressView()
                Text(loadingHostLabel)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .padding(.horizontal, Theme.Spacing.xl)
                stallEscapeInOverlay
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(.systemBackground))
        }
    }

    @ViewBuilder
    private var stallEscapeInOverlay: some View {
        if model.isStalled {
            safariEscapeButton
                .padding(.top, Theme.Spacing.xs)
        }
    }

    @ViewBuilder
    private var floatingStallOverlay: some View {
        if model.hasPaintedDestination && !model.loadFailed && model.isStalled {
            safariEscapeButton
                .padding(.bottom, Theme.Spacing.m)
        }
    }

    @ViewBuilder
    private var failureOverlay: some View {
        if model.loadFailed {
            loadFailedView
        }
    }

    private var safariEscapeButton: some View {
        Button {
            model.openInSystemBrowser(fallback: url)
        } label: {
            Label("Otwórz w Safari", systemImage: "safari")
                .font(.footnote.weight(.medium))
                .foregroundStyle(.primary)
                .padding(.horizontal, Self.escapeHorizontalPadding)
                .padding(.vertical, Self.escapeVerticalPadding)
                .background(.thinMaterial, in: Capsule())
                .overlay(Capsule().stroke(Color.primary.opacity(Self.escapeStrokeOpacity), lineWidth: 0.5))
        }
        .buttonStyle(.plain)
    }

    private var loadingHostLabel: String {
        AffiliateRedirect.displayLabel(current: model.currentURL, fallback: url)
    }

    private var loadFailedView: some View {
        VStack(spacing: 12) {
            Image(systemName: "wifi.exclamationmark")
                .font(.system(size: 40))
                .foregroundColor(.secondary)
            Text("Nie można załadować strony")
                .font(.subheadline)
                .foregroundColor(.secondary)
            Button("Otwórz w Safari") {
                model.openInSystemBrowser(fallback: url)
            }
            .buttonStyle(.bordered)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemBackground))
    }

    private var toolbar: some View {
        HStack {
            Button {
                model.openInSystemBrowser(fallback: url)
            } label: {
                Image(systemName: "globe")
            }
            .buttonStyle(.borderless)

            Spacer()

            HStack(spacing: 48) {
                Button {
                    model.goBack()
                } label: {
                    Image(systemName: "chevron.left")
                }
                .buttonStyle(.borderless)
                .disabled(!model.canGoBack)
                .opacity(model.canGoBack ? 1 : 0.35)

                Button {
                    model.goForward()
                } label: {
                    Image(systemName: "chevron.right")
                }
                .buttonStyle(.borderless)
                .disabled(!model.canGoForward)
                .opacity(model.canGoForward ? 1 : 0.35)
            }

            Spacer()

            Button {
                onClose()
            } label: {
                Image(systemName: "xmark")
            }
            .buttonStyle(.borderless)
        }
        .font(.system(size: 17, weight: .semibold))
        .foregroundStyle(.primary)
        .padding(.horizontal, 28)
        .padding(.top, 14)
        .padding(.bottom, bottomInset + 12)
        .background(.regularMaterial)
    }
}

private struct BrowserWebView: UIViewRepresentable {
    let url: URL
    @ObservedObject var model: BrowserModel
    var allowAnyHost: Bool = false
    var onClose: () -> Void = {}

    private static let safariUserAgentSuffix = "Version/18.0 Mobile/15E148 Safari/604.1"

    func makeCoordinator() -> Coordinator {
        Coordinator(model: model, allowAnyHost: allowAnyHost, onClose: onClose)
    }

    func makeUIView(context: Context) -> WKWebView {
        let webView = WKWebView(frame: .zero, configuration: makeConfiguration())
        webView.isOpaque = false
        webView.backgroundColor = .systemBackground
        webView.scrollView.backgroundColor = .systemBackground
        webView.uiDelegate = context.coordinator
        webView.navigationDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        NoZoomWebView.lock(webView)
        context.coordinator.attach(webView)
        context.coordinator.loadInitial(url, in: webView)
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        context.coordinator.onClose = onClose
        context.coordinator.allowAnyHost = allowAnyHost
        // Force relayout so sheet detent transitions never leave WKWebView with a stale frame.
        uiView.setNeedsLayout()
        guard context.coordinator.loadedURL != url else { return }
        context.coordinator.loadUpdated(url, in: uiView)
    }

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        coordinator.detach(from: uiView)
    }

    private func makeConfiguration() -> WKWebViewConfiguration {
        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        configuration.applicationNameForUserAgent = Self.safariUserAgentSuffix
        // Deny geolocation and push silently so third-party ticket pages never trigger iOS prompts.
        configuration.userContentController.addUserScript(
            WKUserScript(source: Self.permissionStub, injectionTime: .atDocumentStart, forMainFrameOnly: false)
        )
        configuration.userContentController.addUserScript(NoZoomWebView.userScript())
        return configuration
    }

    private static let permissionStub = """
    (function () {
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition = function (_ok, err) { if (err) err({ code: 1, message: 'denied' }); };
        navigator.geolocation.watchPosition = function (_ok, err) { if (err) err({ code: 1, message: 'denied' }); };
        navigator.geolocation.clearWatch = function () {};
      }
      if (window.Notification && Notification.requestPermission) {
        Notification.requestPermission = function () { return Promise.resolve('denied'); };
      }
      if (navigator.permissions && navigator.permissions.query) {
        var q = navigator.permissions.query.bind(navigator.permissions);
        navigator.permissions.query = function (desc) {
          if (desc && (desc.name === 'geolocation' || desc.name === 'notifications')) {
            return Promise.resolve({ state: 'denied', onchange: null });
          }
          return q(desc);
        };
      }
    })();
    """

    @MainActor
    final class Coordinator: NSObject, WKUIDelegate, WKNavigationDelegate {
        let model: BrowserModel
        var allowAnyHost: Bool
        var onClose: () -> Void
        private(set) var loadedURL: URL?
        private var didAutoClose = false
        // Invalidation is thread-safe and runs exclusively during deallocation.
        nonisolated(unsafe) private var observations: [NSKeyValueObservation] = []

        init(model: BrowserModel, allowAnyHost: Bool, onClose: @escaping () -> Void) {
            self.model = model
            self.allowAnyHost = allowAnyHost
            self.onClose = onClose
        }

        deinit {
            observations.forEach { $0.invalidate() }
        }

        func loadInitial(_ url: URL, in webView: WKWebView) {
            loadedURL = url
            webView.load(URLRequest(url: url))
        }

        func loadUpdated(_ url: URL, in webView: WKWebView) {
            loadedURL = url
            didAutoClose = false
            Task { @MainActor [model] in
                model.resetForNewURL()
            }
            webView.load(URLRequest(url: url))
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
        ) {
            guard let url = navigationAction.request.url else {
                decisionHandler(.cancel)
                return
            }
            if navigationAction.targetFrame?.isMainFrame == true,
               !isAllowedWebNavigation(to: url) {
                decisionHandler(.cancel)
                openExternally(url)
                closeIfUncommitted()
                return
            }
            decisionHandler(.allow)
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationResponse: WKNavigationResponse,
            decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void
        ) {
            if isMainFrameHTTPError(navigationResponse) {
                model.markFailed()
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }

        private func isMainFrameHTTPError(_ response: WKNavigationResponse) -> Bool {
            guard response.isForMainFrame,
                  let http = response.response as? HTTPURLResponse else {
                return false
            }
            return http.statusCode >= 400
        }

        private func isAllowedWebNavigation(to url: URL) -> Bool {
            let scheme = url.scheme?.lowercased()
            guard scheme == "http" || scheme == "https" else { return false }
            if allowAnyHost { return true }
            return url.host.map(AllowedWebDomains.isAllowed) == true
        }

        private func openExternally(_ url: URL) {
            guard url.scheme?.lowercased() != "about" else { return }
            UIApplication.shared.open(url)
        }

        private func closeIfUncommitted() {
            guard !model.hasCommittedPage, !didAutoClose else { return }
            didAutoClose = true
            onClose()
        }

        func attach(_ webView: WKWebView) {
            model.webView = webView
            observations = [
                webView.observe(\.canGoBack, options: [.new]) { [weak self, weak webView] _, _ in
                    Task { @MainActor [weak self, weak webView] in
                        guard let self, let webView else { return }
                        self.publishBack(from: webView)
                    }
                },
                webView.observe(\.canGoForward, options: [.new]) { [weak self, weak webView] _, _ in
                    Task { @MainActor [weak self, weak webView] in
                        guard let self, let webView else { return }
                        self.publishForward(from: webView)
                    }
                },
                webView.observe(\.url, options: [.new]) { [weak self, weak webView] _, _ in
                    Task { @MainActor [weak self, weak webView] in
                        guard let self, let webView else { return }
                        self.publishURL(from: webView)
                    }
                },
                webView.observe(\.isLoading, options: [.new]) { [weak self, weak webView] _, _ in
                    Task { @MainActor [weak self, weak webView] in
                        guard let self, let webView else { return }
                        self.publishLoading(from: webView)
                    }
                },
                webView.observe(\.estimatedProgress, options: [.new]) { [weak self, weak webView] _, _ in
                    Task { @MainActor [weak self, weak webView] in
                        guard let self, let webView else { return }
                        self.publishProgress(from: webView)
                    }
                },
            ]
        }

        func detach(from webView: WKWebView) {
            observations.forEach { $0.invalidate() }
            observations.removeAll()
            webView.navigationDelegate = nil
            webView.uiDelegate = nil
            model.cancelStallTimer()
        }

        private func publishBack(from webView: WKWebView) {
            guard model.canGoBack != webView.canGoBack else { return }
            model.canGoBack = webView.canGoBack
        }

        private func publishForward(from webView: WKWebView) {
            guard model.canGoForward != webView.canGoForward else { return }
            model.canGoForward = webView.canGoForward
        }

        private func publishURL(from webView: WKWebView) {
            guard model.currentURL != webView.url else { return }
            model.currentURL = webView.url
        }

        private func publishLoading(from webView: WKWebView) {
            if model.isLoading != webView.isLoading {
                model.isLoading = webView.isLoading
            }
            if !webView.isLoading,
               !model.loadFailed,
               model.hasCommittedPage,
               AffiliateRedirect.isDestination(webView.url) {
                model.markDestinationPainted()
                return
            }
            model.syncStallTimer()
        }

        private func publishProgress(from webView: WKWebView) {
            guard model.estimatedProgress != webView.estimatedProgress else { return }
            model.estimatedProgress = webView.estimatedProgress
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            guard let url = navigationAction.request.url else { return nil }
            if isAllowedWebNavigation(to: url) {
                webView.load(URLRequest(url: url))
            } else {
                openExternally(url)
            }
            return nil
        }

        func webView(
            _ webView: WKWebView,
            requestMediaCapturePermissionFor origin: WKSecurityOrigin,
            initiatedByFrame frame: WKFrameInfo,
            type: WKMediaCaptureType,
            decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void
        ) {
            decisionHandler(.deny)
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            model.loadFailed = false
            model.syncStallTimer()
        }

        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
            // Skip blank affiliate redirect hops so off-allowlist bounces still auto-close.
            guard AffiliateRedirect.isDestination(webView.url) else { return }
            model.hasCommittedPage = true
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard AffiliateRedirect.isDestination(webView.url) else { return }
            model.finishDestinationLoad(stillLoading: webView.isLoading)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            reportFailure(error)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            reportFailure(error)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            model.resetForReload()
            guard webView.url == nil, let loadedURL else {
                webView.reload()
                return
            }
            webView.load(URLRequest(url: loadedURL))
        }

        private func reportFailure(_ error: Error) {
            let nsError = error as NSError
            let interrupted = nsError.domain == "WebKitErrorDomain" && nsError.code == 102
            guard nsError.code != NSURLErrorCancelled, !interrupted else { return }
            model.markFailed()
        }
    }
}

@MainActor
final class BrowserModel: ObservableObject {
    @Published var canGoBack = false
    @Published var canGoForward = false
    @Published var loadFailed = false
    @Published var hasCommittedPage = false
    @Published var hasPaintedDestination = false
    @Published var isLoading = true
    @Published var estimatedProgress: Double = 0
    @Published var isStalled = false
    @Published var currentURL: URL?

    weak var webView: WKWebView?
    private var stallTask: Task<Void, Never>?
    private static let stallTimeout: Duration = .seconds(9)

    var showsProgressBar: Bool {
        isLoading && estimatedProgress < 1 && !loadFailed
    }

    private var isWaitingOnLoad: Bool {
        (!hasPaintedDestination || isLoading) && !loadFailed
    }

    func syncStallTimer() {
        guard isWaitingOnLoad else {
            cancelStallTimer()
            return
        }
        guard stallTask == nil, !isStalled else { return }
        stallTask = Task { @MainActor [weak self] in
            try? await Task.sleep(for: Self.stallTimeout)
            guard !Task.isCancelled, let self, self.isWaitingOnLoad else { return }
            self.isStalled = true
            self.stallTask = nil
        }
    }

    func cancelStallTimer() {
        stallTask?.cancel()
        stallTask = nil
        guard isStalled else { return }
        isStalled = false
    }

    func finishDestinationLoad(stillLoading: Bool) {
        if !stillLoading {
            isLoading = false
            estimatedProgress = 1
        }
        markDestinationPainted()
    }

    func markDestinationPainted() {
        if !hasCommittedPage {
            hasCommittedPage = true
        }
        if !hasPaintedDestination {
            hasPaintedDestination = true
        }
        syncStallTimer()
    }

    func markFailed() {
        loadFailed = true
        cancelStallTimer()
    }

    func resetForReload() {
        loadFailed = false
        hasPaintedDestination = false
        isLoading = true
        estimatedProgress = 0
        cancelStallTimer()
        syncStallTimer()
    }

    func resetForNewURL() {
        hasCommittedPage = false
        currentURL = nil
        resetForReload()
    }

    func goBack() {
        webView?.goBack()
    }

    func goForward() {
        webView?.goForward()
    }

    func openInSystemBrowser(fallback: URL) {
        let target = AffiliateRedirect.externalOpenURL(
            current: currentURL,
            fallback: fallback,
            hasPainted: hasPaintedDestination
        )
        UIApplication.shared.open(target)
    }
}
