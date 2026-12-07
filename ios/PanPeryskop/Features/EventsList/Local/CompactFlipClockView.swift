import SwiftUI

struct CompactFlipClockView: View {
    let time: String

    private static let tileWidth: CGFloat = 18
    private static let tileHeight: CGFloat = 27
    private static let tileCornerRadius: CGFloat = 4.5
    private static let topFlapColor = Color(red: 0.20, green: 0.21, blue: 0.23)
    private static let hingeColor = Color(red: 0.054, green: 0.059, blue: 0.068)
    private static let bottomFlapColor = Color(red: 0.096, green: 0.104, blue: 0.12)
    private static let flapGradient = LinearGradient(
        stops: [
            .init(color: topFlapColor, location: 0),
            .init(color: topFlapColor, location: 0.481),
            .init(color: hingeColor, location: 0.481),
            .init(color: hingeColor, location: 0.519),
            .init(color: bottomFlapColor, location: 0.519),
            .init(color: bottomFlapColor, location: 1),
        ],
        startPoint: .top,
        endPoint: .bottom
    )

    var body: some View {
        let digits = digitStrings
        HStack(spacing: 2.5) {
            digitTile(digits[0])
            digitTile(digits[1])
            colonDots
            digitTile(digits[2])
            digitTile(digits[3])
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityTitle)
    }

    private var accessibilityTitle: String {
        time == "--:--" ? "Cały dzień" : time
    }

    private var digitStrings: [String] {
        let chars = Array(time)
        guard chars.count >= 5 else { return ["-", "-", "-", "-"] }
        return [String(chars[0]), String(chars[1]), String(chars[3]), String(chars[4])]
    }

    private var colonDots: some View {
        VStack(spacing: 4) {
            Circle()
                .fill(Color.white.opacity(0.92))
                .frame(width: 3, height: 3)
            Circle()
                .fill(Color.white.opacity(0.92))
                .frame(width: 3, height: 3)
        }
        .padding(.horizontal, 1)
    }

    private func digitTile(_ text: String) -> some View {
        let shape = RoundedRectangle(cornerRadius: Self.tileCornerRadius, style: .continuous)
        return ZStack {
            shape.fill(Self.flapGradient)
            shape.stroke(Color.white.opacity(0.22), lineWidth: 0.5)
            Text(text)
                .font(.system(size: 14.5, weight: .bold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(.white)
        }
        .frame(width: Self.tileWidth, height: Self.tileHeight)
    }
}
