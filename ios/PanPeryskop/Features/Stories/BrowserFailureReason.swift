import Foundation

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
        guard trimmed.hasPrefix("www.") else { return trimmed }
        let stripped = String(trimmed.dropFirst(4))
        return stripped.isEmpty ? nil : stripped
    }
}
