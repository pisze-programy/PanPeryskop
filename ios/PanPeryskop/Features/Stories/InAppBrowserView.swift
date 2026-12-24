import SwiftUI
import WebKit

// Restrict in-app hosts to keep App Store "Unrestricted Web Access = No" accurate.
enum AllowedWebDomains {
    private static let nonHolidayDomains: Set<String> = [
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
        "panperyskop.app",
    ]

    static let registrableDomains: Set<String> = nonHolidayDomains.union(HolidayProviderRegistry.registrableHosts)

    static func isAllowed(_ host: String) -> Bool {
        let host = host.lowercased()
        guard !isBlocked(host) else { return false }
        return registrableDomains.contains { HolidayProviderRegistry.matchesDomain(host, domain: $0) }
    }

    static func isBlocked(_ host: String) -> Bool {
        HolidayProviderRegistry.isBlockedHost(host)
    }

    static func isHardBlockedURL(_ url: URL) -> Bool {
        if let host = url.host, isBlocked(host) {
            return true
        }
        return HolidayURLValidator.isBlockedHolidayURL(url)
    }
}

enum ExternalSchemePolicy {
    private static let webSchemes: Set<String> = ["http", "https"]
    private static let userTapSchemes: Set<String> = ["mailto", "tel"]

    static func canOpen(_ url: URL, isUserLinkTap: Bool) -> Bool {
        guard !AllowedWebDomains.isHardBlockedURL(url) else { return false }
        guard let scheme = url.scheme?.lowercased() else { return false }
        if webSchemes.contains(scheme) {
            return hasNonEmptyHost(url)
        }
        if userTapSchemes.contains(scheme) {
            return isUserLinkTap
        }
        return false
    }

    private static func hasNonEmptyHost(_ url: URL) -> Bool {
        guard let host = url.host else { return false }
        return !host.isEmpty && !host.contains(where: \.isWhitespace)
    }
}

enum AffiliateRedirect {
    private static let redirectDomains: Set<String> = [
        "pdt.tradedoubler.com",
        "awin1.com",
    ]
    private static let targetQueryKeys: Set<String> = ["url", "ued"]
    private static let maxDecodePasses = 2

    static func isRedirectHost(_ url: URL) -> Bool {
        guard let host = url.host?.lowercased() else { return false }
        return redirectDomains.contains { host == $0 || host.hasSuffix("." + $0) }
    }

    static func isDestination(_ url: URL?) -> Bool {
        guard let url, let scheme = url.scheme?.lowercased() else { return false }
        guard scheme == "http" || scheme == "https" else { return false }
        return !isRedirectHost(url)
    }

    static func displayLabel(current: URL?, fallback: URL) -> String {
        let active = current ?? fallback
        if isRedirectHost(active) {
            return unwrappedHost(from: active) ?? unwrappedHost(from: fallback) ?? "Przekierowanie…"
        }
        return strippedHost(of: active) ?? "Ładowanie…"
    }

    static func hostLabel(current: URL?, fallback: URL?) -> String? {
        if let current, let resolved = resolvedHost(of: current) {
            return resolved
        }
        guard let fallback else { return nil }
        return resolvedHost(of: fallback)
    }

    private static func resolvedHost(of url: URL) -> String? {
        if isRedirectHost(url) {
            return unwrappedHost(from: url)
        }
        return strippedHost(of: url)
    }

    static func externalOpenURL(current: URL?, fallback: URL, hasPainted: Bool) -> URL {
        guard let current, ExternalSchemePolicy.canOpen(current, isUserLinkTap: false) else {
            return fallback
        }
        // Keep the original GET tracking link if Safari opens during a transient POST hop.
        if !hasPainted, isRedirectHost(current) {
            return fallback
        }
        return current
    }

    static func unwrappedHost(from url: URL) -> String? {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return nil
        }
        if let host = queryParamHost(from: components) {
            return host
        }
        guard let query = components.percentEncodedQuery else { return nil }
        return parenthesizedHost(in: query, from: query.startIndex)
    }

    private static func queryParamHost(from components: URLComponents) -> String? {
        let items = components.queryItems ?? []
        return items
            .filter { targetQueryKeys.contains($0.name.lowercased()) }
            .compactMap(\.value)
            .compactMap { decodeWebHost($0) }
            .first
    }

    private static func parenthesizedHost(in query: String, from start: String.Index) -> String? {
        guard let marker = query.range(
            of: "url(",
            options: [.caseInsensitive],
            range: start..<query.endIndex
        ) else {
            return nil
        }
        if isWordBoundary(before: marker.lowerBound, in: query),
           let extracted = balancedParenContent(in: query, from: marker.upperBound),
           let host = decodeWebHost(extracted) {
            return host
        }
        return parenthesizedHost(in: query, from: marker.upperBound)
    }

    private static func isWordBoundary(before index: String.Index, in text: String) -> Bool {
        guard index > text.startIndex else { return true }
        let previous = text[text.index(before: index)]
        return !previous.isLetter && !previous.isNumber && previous != "_"
    }

    private static func balancedParenContent(in text: String, from contentStart: String.Index) -> String? {
        var index = contentStart
        var depth = 1
        while index < text.endIndex && depth > 0 {
            depth = updatedParenDepth(depth, for: text[index])
            index = advanceIfStillOpen(index, depth: depth, in: text)
        }
        guard depth == 0 else { return nil }
        return String(text[contentStart..<index])
    }

    private static func updatedParenDepth(_ depth: Int, for character: Character) -> Int {
        if character == "(" { return depth + 1 }
        if character == ")" { return depth - 1 }
        return depth
    }

    private static func advanceIfStillOpen(
        _ index: String.Index,
        depth: Int,
        in text: String
    ) -> String.Index {
        depth == 0 ? index : text.index(after: index)
    }

    private static func decodeWebHost(_ raw: String, remainingPasses: Int = maxDecodePasses) -> String? {
        let candidate = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let host = parseWebHost(candidate) {
            return host
        }
        guard remainingPasses > 0,
              let decoded = candidate.removingPercentEncoding,
              decoded != candidate else {
            return nil
        }
        return decodeWebHost(decoded, remainingPasses: remainingPasses - 1)
    }

    private static func parseWebHost(_ raw: String) -> String? {
        guard let target = parsedURL(from: raw),
              let scheme = target.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              !isRedirectHost(target) else {
            return nil
        }
        return strippedHost(of: target)
    }

    private static func parsedURL(from raw: String) -> URL? {
        if let direct = URL(string: raw) {
            return direct
        }
        guard let schemeSeparator = raw.range(of: "://") else { return nil }
        let afterScheme = raw[schemeSeparator.upperBound...]
        let authorityEnd = afterScheme.firstIndex(where: { $0 == "/" || $0 == "?" || $0 == "#" }) ?? raw.endIndex
        return URL(string: String(raw[..<authorityEnd]))
    }

    private static func strippedHost(of url: URL) -> String? {
        guard let host = url.host?.lowercased(),
              !host.isEmpty,
              !host.contains(where: \.isWhitespace) else {
            return nil
        }
        if host.hasPrefix("www.") {
            return String(host.dropFirst(4))
        }
        return host
    }
}

enum BrowserFailureReason: Equatable, Sendable {
    case notFound(Int)
    case rateLimitedOrBlocked(Int)
    case serverError(Int)
    case offline
    case timeout
    case generic(String?)

    var iconName: String {
        switch self {
        case .notFound: return "doc.questionmark"
        case .rateLimitedOrBlocked: return "exclamationmark.shield"
        case .serverError: return "exclamationmark.icloud"
        case .offline: return "wifi.exclamationmark"
        case .timeout: return "clock.badge.exclamationmark"
        case .generic: return "exclamationmark.triangle"
        }
    }

    var title: String {
        switch self {
        case .notFound: return "Oferta może być już nieaktualna"
        case .rateLimitedOrBlocked: return "Strona chwilowo ograniczyła dostęp"
        case .serverError: return "Strona organizatora chwilowo nie odpowiada"
        case .offline: return "Brak połączenia z internetem"
        case .timeout: return "Strona ładuje się zbyt długo"
        case .generic: return "Nie można załadować strony"
        }
    }

    var subtitle: String? {
        switch self {
        case .notFound(let code):
            return "Strona organizatora nie została znaleziona (błąd \(code))."
        case .rateLimitedOrBlocked:
            return "Spróbuj ponownie za chwilę lub otwórz stronę w Safari."
        case .serverError(let code):
            return "Błąd serwera (\(code)). Spróbuj ponownie za chwilę."
        case .offline:
            return "Sprawdź połączenie sieciowe i spróbuj ponownie."
        case .timeout:
            return "Spróbuj ponownie lub otwórz w Safari."
        case .generic(let host):
            return Self.cleanedHost(host)
        }
    }

    var showsSafariCTA: Bool {
        switch self {
        case .offline: return false
        case .notFound, .rateLimitedOrBlocked, .serverError, .timeout, .generic: return true
        }
    }

    static func fromHTTPStatus(_ statusCode: Int, host: String? = nil) -> BrowserFailureReason {
        switch statusCode {
        case 404, 410:
            return .notFound(statusCode)
        case 403, 429:
            return .rateLimitedOrBlocked(statusCode)
        case 500...599:
            return .serverError(statusCode)
        default:
            return .generic(cleanedHost(host))
        }
    }

    static func fromError(_ error: Error, host: String? = nil) -> BrowserFailureReason {
        let nsError = error as NSError
        guard nsError.domain == NSURLErrorDomain else {
            return .generic(cleanedHost(host))
        }
        return fromURLErrorCode(nsError.code, host: host)
    }

    private static func fromURLErrorCode(_ code: Int, host: String?) -> BrowserFailureReason {
        switch code {
        case NSURLErrorNotConnectedToInternet,
             NSURLErrorNetworkConnectionLost,
             NSURLErrorDataNotAllowed:
            return .offline
        case NSURLErrorTimedOut:
            return .timeout
        default:
            return .generic(cleanedHost(host))
        }
    }

    private static func cleanedHost(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !trimmed.isEmpty else { return nil }
        if trimmed.hasPrefix("www.") {
            let stripped = String(trimmed.dropFirst(4))
            return stripped.isEmpty ? nil : stripped
        }
        return trimmed
    }
}

struct InAppBrowserView: View {
    let url: URL
    var bottomInset: CGFloat = 0
    var allowAnyHost: Bool = false
    var showsShareButton: Bool = false
    var trackOutboundOnAppear: Bool = true
    var outboundKind: ContentKind? = nil
    var outboundId: String? = nil
    var outboundName: String? = nil
    var onShareTapped: (() -> Void)? = nil
    var onClose: () -> Void = {}

    @StateObject private var model = BrowserModel()
    @State private var trackedURL: URL?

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
            trackOutboundOnce()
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
        if !model.hasPaintedDestination && !model.hasFailed {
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
        if model.hasPaintedDestination && !model.hasFailed && model.isStalled {
            safariEscapeButton
                .padding(.bottom, Theme.Spacing.m)
        }
    }

    @ViewBuilder
    private var failureOverlay: some View {
        if let reason = model.failureReason {
            loadFailedView(for: reason)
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

    private func loadFailedView(for reason: BrowserFailureReason) -> some View {
        VStack(spacing: Theme.Spacing.m) {
            Image(systemName: reason.iconName)
                .font(.system(size: 40))
                .foregroundStyle(.secondary)
            VStack(spacing: Theme.Spacing.xs) {
                Text(reason.title)
                    .font(.headline)
                    .foregroundStyle(.primary)
                    .multilineTextAlignment(.center)
                failureSubtitle(reason.subtitle)
            }
            failureActions(for: reason)
        }
        .padding(.horizontal, Theme.Spacing.xl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemBackground))
    }

    @ViewBuilder
    private func failureSubtitle(_ text: String?) -> some View {
        if let text {
            Text(text)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
    }

    private func failureActions(for reason: BrowserFailureReason) -> some View {
        VStack(spacing: Theme.Spacing.s) {
            Button("Spróbuj ponownie") {
                model.retry(fallback: url)
            }
            .buttonStyle(.borderedProminent)
            safariFailureButton(visible: reason.showsSafariCTA)
        }
        .padding(.top, Theme.Spacing.xs)
    }

    @ViewBuilder
    private func safariFailureButton(visible: Bool) -> some View {
        if visible {
            Button("Otwórz w Safari") {
                model.openInSystemBrowser(fallback: url)
            }
            .buttonStyle(.bordered)
        }
    }

    private var shareURL: URL {
        AffiliateRedirect.externalOpenURL(
            current: model.currentURL,
            fallback: url,
            hasPainted: model.hasPaintedDestination
        )
    }

    private var toolbar: some View {
        HStack(spacing: 0) {
            Button {
                model.openInSystemBrowser(fallback: url)
            } label: {
                Image(systemName: "globe")
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Otwórz w Safari")

            Spacer()

            shareToolbarButton

            Button {
                model.goBack()
            } label: {
                Image(systemName: "chevron.left")
            }
            .buttonStyle(.borderless)
            .disabled(!model.canGoBack)
            .opacity(model.canGoBack ? 1 : 0.35)
            .accessibilityLabel("Wstecz")

            Spacer()

            Button {
                model.goForward()
            } label: {
                Image(systemName: "chevron.right")
            }
            .buttonStyle(.borderless)
            .disabled(!model.canGoForward)
            .opacity(model.canGoForward ? 1 : 0.35)
            .accessibilityLabel("Dalej")

            Spacer()

            Button {
                onClose()
            } label: {
                Image(systemName: "xmark")
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Zamknij")
        }
        .font(.system(size: 17, weight: .semibold))
        .foregroundStyle(.primary)
        .padding(.horizontal, 28)
        .padding(.top, 14)
        .padding(.bottom, bottomInset + 12)
        .background(.regularMaterial)
    }

    @ViewBuilder
    private var shareToolbarButton: some View {
        if showsShareButton {
            ShareLink(item: shareURL) {
                Image(systemName: "square.and.arrow.up")
            }
            .buttonStyle(.borderless)
            .simultaneousGesture(TapGesture().onEnded { onShareTapped?() })
            .accessibilityLabel("Udostępnij link")

            Spacer()
        }
    }

    private func trackOutboundOnce() {
        guard trackOutboundOnAppear, trackedURL != url else { return }
        trackedURL = url
        MetaSignals.outbound(url: url)
        ProductAnalytics.outbound(
            url: url,
            name: outboundName,
            id: outboundId,
            kind: outboundKind
        )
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
        private static let maxProcessTerminationRetries = 2
        let model: BrowserModel
        var allowAnyHost: Bool
        var onClose: () -> Void
        private(set) var loadedURL: URL?
        private var didAutoClose = false
        private var loadGeneration = 0
        private var activeNavigationGeneration = 0
        private var processTerminationRetryCount = 0
        private var pendingLoadTask: Task<Void, Never>?
        // Invalidation is thread-safe and runs exclusively during deallocation.
        nonisolated(unsafe) private var observations: [NSKeyValueObservation] = []

        private var isCurrentLoadActive: Bool {
            loadGeneration > 0 && activeNavigationGeneration == loadGeneration
        }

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
            didAutoClose = false
            processTerminationRetryCount = 0
            pendingLoadTask?.cancel()
            pendingLoadTask = nil
            loadGeneration += 1
            activeNavigationGeneration = loadGeneration
            webView.load(URLRequest(url: url))
        }

        func loadUpdated(_ url: URL, in webView: WKWebView) {
            loadedURL = url
            didAutoClose = false
            processTerminationRetryCount = 0
            loadGeneration += 1
            let generation = loadGeneration
            pendingLoadTask?.cancel()
            webView.stopLoading()
            pendingLoadTask = Task { @MainActor [weak self, weak webView] in
                guard !Task.isCancelled, let self, let webView, generation == self.loadGeneration else {
                    return
                }
                self.pendingLoadTask = nil
                self.model.resetForNewURL()
                self.activeNavigationGeneration = generation
                webView.load(URLRequest(url: url))
            }
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
        ) {
            guard isCurrentLoadActive, let url = navigationAction.request.url else {
                decisionHandler(.cancel)
                return
            }
            if AllowedWebDomains.isHardBlockedURL(url) {
                decisionHandler(.cancel)
                closeIfUncommitted()
                return
            }
            if navigationAction.targetFrame?.isMainFrame == true,
               !isAllowedWebNavigation(to: url) {
                decisionHandler(.cancel)
                openExternally(url, isUserLinkTap: navigationAction.navigationType == .linkActivated)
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
            guard isCurrentLoadActive else {
                decisionHandler(.cancel)
                return
            }
            if BrowserModel.shouldCancelNavigationResponse(
                isForMainFrame: navigationResponse.isForMainFrame,
                response: navigationResponse.response,
                hasPaintedDestination: model.hasPaintedDestination
            ) {
                let statusCode = (navigationResponse.response as? HTTPURLResponse)?.statusCode ?? 0
                let host = AffiliateRedirect.hostLabel(
                    current: navigationResponse.response.url ?? webView.url,
                    fallback: loadedURL
                )
                model.markFailed(reason: BrowserFailureReason.fromHTTPStatus(statusCode, host: host))
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }

        private func isAllowedWebNavigation(to url: URL) -> Bool {
            guard !AllowedWebDomains.isHardBlockedURL(url) else { return false }
            let scheme = url.scheme?.lowercased()
            guard scheme == "http" || scheme == "https" else { return false }
            if allowAnyHost { return true }
            return url.host.map(AllowedWebDomains.isAllowed) == true
        }

        private func openExternally(_ url: URL, isUserLinkTap: Bool) {
            guard !AllowedWebDomains.isHardBlockedURL(url),
                  ExternalSchemePolicy.canOpen(url, isUserLinkTap: isUserLinkTap)
            else {
                return
            }
            UIApplication.shared.open(url)
        }

        private func closeIfUncommitted() {
            guard !model.hasCommittedPage, !didAutoClose else { return }
            didAutoClose = true
            onClose()
        }

        func attach(_ webView: WKWebView) {
            model.webView = webView
            model.onBeforeRetry = { [weak self] in
                self?.processTerminationRetryCount = 0
            }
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
            pendingLoadTask?.cancel()
            pendingLoadTask = nil
            loadGeneration += 1
            observations.forEach { $0.invalidate() }
            observations.removeAll()
            webView.navigationDelegate = nil
            webView.uiDelegate = nil
            model.onBeforeRetry = nil
            model.cancelStallTimer()
        }

        private func publishBack(from webView: WKWebView) {
            guard isCurrentLoadActive, model.canGoBack != webView.canGoBack else { return }
            model.canGoBack = webView.canGoBack
        }

        private func publishForward(from webView: WKWebView) {
            guard isCurrentLoadActive, model.canGoForward != webView.canGoForward else { return }
            model.canGoForward = webView.canGoForward
        }

        private func publishURL(from webView: WKWebView) {
            guard isCurrentLoadActive, model.currentURL != webView.url else { return }
            model.currentURL = webView.url
        }

        private func publishLoading(from webView: WKWebView) {
            guard isCurrentLoadActive else { return }
            if model.isLoading != webView.isLoading {
                model.isLoading = webView.isLoading
            }
            if !webView.isLoading,
               !model.hasFailed,
               model.hasCommittedPage,
               AffiliateRedirect.isDestination(webView.url) {
                model.markDestinationPainted()
                return
            }
            model.syncStallTimer()
        }

        private func publishProgress(from webView: WKWebView) {
            guard isCurrentLoadActive, model.estimatedProgress != webView.estimatedProgress else { return }
            model.estimatedProgress = webView.estimatedProgress
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            guard let url = navigationAction.request.url,
                  !AllowedWebDomains.isHardBlockedURL(url)
            else {
                return nil
            }
            if isAllowedWebNavigation(to: url) {
                webView.load(URLRequest(url: url))
            } else {
                openExternally(url, isUserLinkTap: navigationAction.navigationType == .linkActivated)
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
            guard isCurrentLoadActive else { return }
            model.clearFailure()
            model.syncStallTimer()
        }

        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
            guard isCurrentLoadActive else { return }
            // Skip blank affiliate redirect hops so off-allowlist bounces auto-close without a white flash.
            guard AffiliateRedirect.isDestination(webView.url) else { return }
            publishURL(from: webView)
            model.markDestinationPainted()
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard isCurrentLoadActive else { return }
            guard AffiliateRedirect.isDestination(webView.url) else { return }
            processTerminationRetryCount = 0
            publishURL(from: webView)
            model.finishDestinationLoad(stillLoading: webView.isLoading)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            guard isCurrentLoadActive else { return }
            reportFailure(error)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            guard isCurrentLoadActive else { return }
            reportFailure(error)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            guard isCurrentLoadActive else { return }
            guard processTerminationRetryCount < Self.maxProcessTerminationRetries else {
                let host = AffiliateRedirect.hostLabel(current: webView.url, fallback: loadedURL)
                model.markFailed(reason: .generic(host))
                return
            }
            processTerminationRetryCount += 1
            model.resetForReload()
            reloadAfterTermination(in: webView)
        }

        private func reloadAfterTermination(in webView: WKWebView) {
            guard Self.shouldReloadInitialURL(for: webView.url), let loadedURL else {
                webView.reload()
                return
            }
            webView.load(URLRequest(url: loadedURL))
        }

        private static func shouldReloadInitialURL(for currentURL: URL?) -> Bool {
            guard let currentURL else { return true }
            if currentURL.absoluteString.lowercased() == "about:blank" { return true }
            if AffiliateRedirect.isRedirectHost(currentURL) { return true }
            return !AffiliateRedirect.isDestination(currentURL)
        }

        private func reportFailure(_ error: Error) {
            let nsError = error as NSError
            let interrupted = nsError.domain == "WebKitErrorDomain" && nsError.code == 102
            guard nsError.code != NSURLErrorCancelled, !interrupted else { return }
            let failingURL = nsError.userInfo[NSURLErrorFailingURLErrorKey] as? URL
            let host = AffiliateRedirect.hostLabel(
                current: failingURL ?? model.currentURL,
                fallback: loadedURL
            )
            model.markFailed(reason: BrowserFailureReason.fromError(error, host: host))
        }
    }
}

@MainActor
final class BrowserModel: ObservableObject {
    @Published var canGoBack = false
    @Published var canGoForward = false
    @Published var failureReason: BrowserFailureReason?
    @Published var hasCommittedPage = false
    @Published var hasPaintedDestination = false
    @Published var isLoading = true
    @Published var estimatedProgress: Double = 0
    @Published var isStalled = false
    @Published var currentURL: URL?

    weak var webView: WKWebView?
    var onBeforeRetry: (() -> Void)?
    private var stallTask: Task<Void, Never>?
    private static let stallTimeout: Duration = .seconds(9)

    var hasFailed: Bool {
        failureReason != nil
    }

    var showsProgressBar: Bool {
        isLoading && estimatedProgress < 1 && !hasFailed
    }

    private var isWaitingOnLoad: Bool {
        (!hasPaintedDestination || isLoading) && !hasFailed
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

    func markFailed(reason: BrowserFailureReason) {
        failureReason = reason
        isLoading = false
        cancelStallTimer()
    }

    func clearFailure() {
        failureReason = nil
    }

    func resetForReload() {
        failureReason = nil
        hasPaintedDestination = false
        isLoading = true
        estimatedProgress = 0
        cancelStallTimer()
        syncStallTimer()
    }

    func retry(fallback: URL) {
        let target = Self.retryTargetURL(
            current: currentURL ?? webView?.url,
            fallback: fallback,
            hasCommittedPage: hasCommittedPage
        )
        resetForReload()
        guard let webView else { return }
        onBeforeRetry?()
        webView.load(URLRequest(url: target))
    }

    nonisolated static func retryTargetURL(
        current: URL?,
        fallback: URL,
        hasCommittedPage: Bool
    ) -> URL {
        guard hasCommittedPage,
              let current,
              AffiliateRedirect.isDestination(current),
              ExternalSchemePolicy.canOpen(current, isUserLinkTap: false)
        else {
            return fallback
        }
        return current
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
        guard ExternalSchemePolicy.canOpen(target, isUserLinkTap: true) else { return }
        UIApplication.shared.open(target)
    }

    nonisolated static func shouldCancelNavigationResponse(
        isForMainFrame: Bool,
        response: URLResponse,
        hasPaintedDestination: Bool
    ) -> Bool {
        guard isForMainFrame,
              !hasPaintedDestination,
              let http = response as? HTTPURLResponse else {
            return false
        }
        guard http.statusCode >= 400 else { return false }
        return !isCloudflareChallenge(http) && !isAwsWafChallenge(http)
    }

    nonisolated static func isCloudflareChallenge(_ response: HTTPURLResponse) -> Bool {
        if let mitigated = normalizedHeader("cf-mitigated", in: response),
           mitigated.contains("challenge") {
            return true
        }
        return normalizedHeader("cf-chl-out", in: response) != nil
    }

    nonisolated static func isAwsWafChallenge(_ response: HTTPURLResponse) -> Bool {
        guard let action = normalizedHeader("x-amzn-waf-action", in: response) else {
            return false
        }
        return action.contains("challenge") || action.contains("captcha")
    }

    nonisolated private static func normalizedHeader(_ name: String, in response: HTTPURLResponse) -> String? {
        guard let raw = response.value(forHTTPHeaderField: name)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased(),
              !raw.isEmpty else {
            return nil
        }
        return raw
    }
}
