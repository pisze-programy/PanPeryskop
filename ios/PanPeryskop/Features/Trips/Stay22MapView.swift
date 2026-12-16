import SwiftUI
import UIKit
import WebKit

struct Stay22MapView: UIViewRepresentable {
    let url: URL
    var isInteractive = true
    var destinationId: String? = nil
    var destinationName: String? = nil
    var onFailure: () -> Void = {}

    func makeCoordinator() -> Coordinator {
        Coordinator(
            destinationId: destinationId,
            destinationName: destinationName,
            onFailure: onFailure
        )
    }

    func makeUIView(context: Context) -> WKWebView {
        let webView = WebKitWarmup.take() ?? makeWebView()
        configure(webView, context: context)
        context.coordinator.loaded = url
        webView.load(request(url))
        return webView
    }

    private func request(_ url: URL) -> URLRequest {
        URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 30)
    }

    private func makeWebView() -> WKWebView {
        WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
    }

    private func configure(_ webView: WKWebView, context: Context) {
        webView.isHidden = false
        webView.isUserInteractionEnabled = isInteractive
        webView.isOpaque = true
        webView.backgroundColor = .systemBackground
        webView.uiDelegate = context.coordinator
        webView.navigationDelegate = context.coordinator
        lockZoom(on: webView)
    }

    private func lockZoom(on webView: WKWebView) {
        guard !isInteractive else { return }
        webView.configuration.userContentController.addUserScript(NoZoomWebView.userScript())
        NoZoomWebView.lock(webView)
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        webView.isUserInteractionEnabled = isInteractive
        context.coordinator.destinationId = destinationId
        context.coordinator.destinationName = destinationName
        guard context.coordinator.loaded != url else { return }
        context.coordinator.loaded = url
        webView.load(request(url))
    }

    @MainActor
    final class Coordinator: NSObject, WKUIDelegate, WKNavigationDelegate {
        var destinationId: String?
        var destinationName: String?
        private let onFailure: () -> Void
        var loaded: URL?

        init(
            destinationId: String?,
            destinationName: String?,
            onFailure: @escaping () -> Void
        ) {
            self.destinationId = destinationId
            self.destinationName = destinationName
            self.onFailure = onFailure
        }

        private static let webKitErrorDomain = "WebKitErrorDomain"
        private static let frameLoadInterruptedCode = 102

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
        ) {
            guard let url = navigationAction.request.url,
                  navigationAction.targetFrame?.isMainFrame == true else {
                decisionHandler(.allow)
                return
            }
            if Self.isAllowedMainFrameURL(url) {
                decisionHandler(.allow)
                return
            }
            decisionHandler(.cancel)
            openExternally(url, navigationType: navigationAction.navigationType)
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if let url = navigationAction.request.url {
                openExternally(url, navigationType: navigationAction.navigationType)
            }
            return nil
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            report(error)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            report(error)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            webView.reload()
        }

        static func isAllowedMainFrameURL(_ url: URL) -> Bool {
            isBlankURL(url) || isWidgetPage(url)
        }

        static func shouldIgnoreNavigationError(_ error: Error) -> Bool {
            let nsError = error as NSError
            if nsError.code == NSURLErrorCancelled { return true }
            return nsError.domain == webKitErrorDomain && nsError.code == frameLoadInterruptedCode
        }

        private func report(_ error: Error) {
            guard !Self.shouldIgnoreNavigationError(error) else { return }
            onFailure()
        }

        private static func isBlankURL(_ url: URL) -> Bool {
            url.scheme?.lowercased() == "about"
        }

        private static func isWebURL(_ url: URL) -> Bool {
            let scheme = url.scheme?.lowercased()
            return scheme == "http" || scheme == "https"
        }

        private static func isAllezURL(_ url: URL) -> Bool {
            url.path.lowercased().contains("/allez")
        }

        private static func isWidgetPage(_ url: URL) -> Bool {
            guard isWebURL(url), !isAllezURL(url) else { return false }
            guard let host = url.host?.lowercased() else { return false }
            return host == "stay22.com" || host.hasSuffix(".stay22.com")
        }

        private func shouldTrackCheckout(_ url: URL, navigationType: WKNavigationType) -> Bool {
            navigationType == .linkActivated || Self.isAllezURL(url)
        }

        private func openExternally(_ url: URL, navigationType: WKNavigationType) {
            guard Self.isWebURL(url) else { return }
            let track = shouldTrackCheckout(url, navigationType: navigationType)
            Task { @MainActor in
                trackCheckout(url, enabled: track)
                UIApplication.shared.open(url)
            }
        }

        private func trackCheckout(_ url: URL, enabled: Bool) {
            guard enabled else { return }
            let host = url.host ?? "stay22"
            let targetId = destinationId ?? host
            let targetName = destinationName ?? "Stay22"
            MetaSignals.checkout(kind: .stay, id: host, name: "Stay22")
            ProductAnalytics.bookingTapped(
                kind: .stay,
                id: targetId,
                name: targetName,
                extra: ["host": host, "surface": "stays"]
            )
        }
    }
}
