import Foundation

/// Provider words that must reach the user in their own language. The value is
/// a word map per language; a missing key falls back to the original string, so
/// an unknown provider value is shown rather than hidden.
enum Vocabulary {
    static func word(_ key: String, language: String) -> String? {
        byLanguage[code(of: language)]?[key.lowercased().trimmingCharacters(in: .whitespaces)]
    }

    private static func code(of language: String) -> String {
        String(language.prefix { $0 != "_" && $0 != "-" }).lowercased()
    }

    private static let byLanguage: [String: [String: String]] = [
        "pl": polish,
    ]

    private static let polish: [String: String] = [
        "marathon": "Maraton",
        "half marathon": "Półmaraton",
        "ultra marathon": "Ultramaraton",
        "ultramarathon": "Ultramaraton",
        "all inclusive": "All Inclusive",
        "all inclusive 24h": "All Inclusive 24h",
        "ultra ai": "All Inclusive 24h",
        "ultra all inclusive": "All Inclusive 24h",
        "maxx ai": "All Inclusive 24h",
        "maxx all inclusive": "All Inclusive 24h",
        "luxury all inclusive": "All Inclusive 24h",
        "all inclusive plus": "All Inclusive 24h",
        "all inclusive light": "All Inclusive",
        "all inclusive soft": "All Inclusive",
        "dine around": "All Inclusive 24h",
        "full board": "Trzy posiłki",
        "full board plus": "Trzy posiłki",
        "fb": "Trzy posiłki",
        "half board": "Dwa posiłki",
        "half board plus": "Dwa posiłki",
        "hb": "Dwa posiłki",
        "bed & breakfast": "Śniadania",
        "bed and breakfast": "Śniadania",
        "breakfast": "Śniadania",
        "bb": "Śniadania",
        "room only": "Własne",
        "self catering": "Własne",
        "ro": "Własne",
        "bez wyżywienia": "Własne",
        "własne (wł)": "Własne",
        "zgodnie z programem": "Zgodnie z programem",
    ]
}
