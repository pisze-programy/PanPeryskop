import SwiftUI
import UIKit

struct HolidayCountryFlagView: View, Equatable {
    enum Style: Equatable, Hashable, Sendable {
        case circle
        case roundedRect

        var bitmapSize: CGSize {
            switch self {
            case .circle:
                return CGSize(width: Self.circleSize, height: Self.circleSize)
            case .roundedRect:
                return CGSize(width: Self.rectWidth, height: Self.rectHeight)
            }
        }

        var cacheKey: String {
            switch self {
            case .circle: return "c"
            case .roundedRect: return "r"
            }
        }

        fileprivate static let circleSize: CGFloat = 22
        fileprivate static let rectWidth: CGFloat = 14
        fileprivate static let rectHeight: CGFloat = 10
    }

    let country: String
    let style: Style

    @Environment(\.displayScale) private var displayScale

    private static let rectCornerRadius: CGFloat = 2

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.country == rhs.country && lhs.style == rhs.style
    }

    var body: some View {
        switch style {
        case .circle:
            circleFlag
        case .roundedRect:
            roundedRectFlag
        }
    }

    private var circleFlag: some View {
        flagImage
            .frame(width: Style.circleSize, height: Style.circleSize)
            .clipShape(Circle())
            .overlay(Circle().stroke(Color.white.opacity(0.85), lineWidth: 1.25))
            .shadow(color: .black.opacity(0.28), radius: 2, x: 0, y: 1)
            .accessibilityHidden(true)
    }

    private var roundedRectFlag: some View {
        let shape = RoundedRectangle(cornerRadius: Self.rectCornerRadius, style: .continuous)
        return flagImage
            .frame(width: Style.rectWidth, height: Style.rectHeight)
            .clipShape(shape)
            .overlay(shape.stroke(Color.primary.opacity(0.16), lineWidth: 0.5))
            .accessibilityHidden(true)
    }

    private var flagImage: some View {
        Image(uiImage: FlagImageCache.image(for: country, style: style, scale: displayScale))
            .resizable()
    }
}

@MainActor
private enum FlagImageCache {
    private static var images: [String: UIImage] = [:]

    static func image(
        for country: String,
        style: HolidayCountryFlagView.Style,
        scale: CGFloat
    ) -> UIImage {
        let normalizedScale = max(1, scale.rounded())
        let key = "\(country)|\(style.cacheKey)|\(Int(normalizedScale))"
        if let hit = images[key] {
            return hit
        }
        let design = FlagDesign.resolve(for: country)
        let rendered = FlagRenderer.render(design, size: style.bitmapSize, scale: normalizedScale)
        images[key] = rendered
        return rendered
    }
}

private enum FlagDesign {
    case horizontal([UIColor], weights: [CGFloat]? = nil, emblem: FlagEmblem = .none)
    case vertical([UIColor], weights: [CGFloat]? = nil, emblem: FlagEmblem = .none)
    case hoistHorizontal(hoist: UIColor, hoistRatio: CGFloat, stripes: [UIColor])
    case solid(UIColor, emblem: FlagEmblem)
    case greece
    case dominican
    case seychelles
    case tanzania
    case capeVerde
    case georgia
    case unitedKingdom
    case cuba
    case jordan
    case jamaica
    case qatar
    case maldives
    case sriLanka
    case unitedStates
    case sweden
    case caribbean
    case bahrain
    case brazil
    case fallback

    enum FlagEmblem {
        case none
        case goldDot
        case whiteCrescentStar(UIColor)
        case redCircleCrescent
        case copperIsland
        case greenStar
        case goldStar
        case blackEagle
        case goldBorderEmblem
        case maltaCross
        case croatiaShield
        case kenyaShield
        case portugalShield
    }

    static func resolve(for country: String) -> FlagDesign {
        let key = PolishFuzzyMatcher.normalize(country)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return lookup[key] ?? .fallback
    }

    private static let red = UIColor(red: 0.82, green: 0.08, blue: 0.16, alpha: 1)
    private static let darkRed = UIColor(red: 0.65, green: 0.06, blue: 0.14, alpha: 1)
    private static let white = UIColor.white
    private static let black = UIColor(red: 0.09, green: 0.09, blue: 0.10, alpha: 1)
    private static let blue = UIColor(red: 0.05, green: 0.30, blue: 0.68, alpha: 1)
    private static let navy = UIColor(red: 0.04, green: 0.16, blue: 0.44, alpha: 1)
    private static let green = UIColor(red: 0.04, green: 0.50, blue: 0.26, alpha: 1)
    private static let darkGreen = UIColor(red: 0.02, green: 0.38, blue: 0.20, alpha: 1)
    private static let yellow = UIColor(red: 0.98, green: 0.80, blue: 0.08, alpha: 1)
    private static let orange = UIColor(red: 0.94, green: 0.52, blue: 0.08, alpha: 1)

    private static let lookup: [String: FlagDesign] = [
        "egipt": .horizontal([red, white, black], emblem: .goldDot),
        "turcja": .solid(red, emblem: .whiteCrescentStar(red)),
        "malta": .vertical([white, red], emblem: .maltaCross),
        "hiszpania": .horizontal([red, yellow, red], weights: [1, 2, 1], emblem: .goldDot),
        "grecja": .greece,
        "tunezja": .solid(red, emblem: .redCircleCrescent),
        "cypr": .solid(white, emblem: .copperIsland),
        "malediwy": .maldives,
        "dominikana": .dominican,
        "emiraty arabskie": .hoistHorizontal(hoist: red, hoistRatio: 0.26, stripes: [green, white, black]),
        "zjednoczone emiraty arabskie": .hoistHorizontal(hoist: red, hoistRatio: 0.26, stripes: [green, white, black]),
        "tajlandia": .horizontal([red, white, navy, white, red], weights: [1, 1, 2, 1, 1]),
        "meksyk": .vertical([darkGreen, white, red], emblem: .goldDot),
        "seszele": .seychelles,
        "mauritius": .horizontal([red, blue, yellow, green]),
        "wlochy": .vertical([green, white, red]),
        "portugalia": .vertical([darkGreen, red], weights: [2, 3], emblem: .portugalShield),
        "chorwacja": .horizontal([red, white, blue], emblem: .croatiaShield),
        "bulgaria": .horizontal([white, green, red]),
        "albania": .solid(red, emblem: .blackEagle),
        "czarnogora": .solid(red, emblem: .goldBorderEmblem),
        "maroko": .solid(darkRed, emblem: .greenStar),
        "kenia": .horizontal([black, white, darkRed, white, darkGreen], weights: [5, 1, 5, 1, 5], emblem: .kenyaShield),
        "tanzania": .tanzania,
        "zanzibar": .tanzania,
        "sri lanka": .sriLanka,
        "wyspy zielonego przyladka": .capeVerde,
        "ziel. przyladek": .capeVerde,
        "ziel przyladek": .capeVerde,
        "indonezja": .horizontal([red, white]),
        "gambia": .horizontal([red, white, blue, white, green], weights: [5, 1, 4, 1, 5]),
        "wietnam": .solid(red, emblem: .goldStar),
        "gruzja": .georgia,
        "austria": .horizontal([red, white, red]),
        "francja": .vertical([navy, white, red]),
        "wegry": .horizontal([red, white, darkGreen]),
        "irlandia": .vertical([green, white, orange]),
        "wielka brytania": .unitedKingdom,
        "polska": .horizontal([white, red]),
        "kuba": .cuba,
        "oman": .hoistHorizontal(hoist: red, hoistRatio: 0.28, stripes: [white, red, green]),
        "jamajka": .jamaica,
        "katar": .qatar,
        "jordania": .jordan,
        "madagaskar": .hoistHorizontal(hoist: white, hoistRatio: 0.33, stripes: [red, green]),
        "usa": .unitedStates,
        "stany zjednoczone": .unitedStates,
        "szwecja": .sweden,
        "karaiby": .caribbean,
        "bahrajn": .bahrain,
        "brazylia": .brazil,
    ]
}

private enum FlagRenderer {
    private static let red = UIColor(red: 0.82, green: 0.08, blue: 0.16, alpha: 1)
    private static let navy = UIColor(red: 0.04, green: 0.16, blue: 0.44, alpha: 1)
    private static let blue = UIColor(red: 0.05, green: 0.30, blue: 0.68, alpha: 1)
    private static let skyBlue = UIColor(red: 0.12, green: 0.62, blue: 0.86, alpha: 1)
    private static let green = UIColor(red: 0.04, green: 0.50, blue: 0.26, alpha: 1)
    private static let darkGreen = UIColor(red: 0.02, green: 0.38, blue: 0.20, alpha: 1)
    private static let yellow = UIColor(red: 0.98, green: 0.80, blue: 0.08, alpha: 1)
    private static let gold = UIColor(red: 0.86, green: 0.66, blue: 0.14, alpha: 1)
    private static let maroon = UIColor(red: 0.54, green: 0.08, blue: 0.22, alpha: 1)
    private static let orange = UIColor(red: 0.94, green: 0.52, blue: 0.08, alpha: 1)
    private static let black = UIColor(red: 0.09, green: 0.09, blue: 0.10, alpha: 1)
    private static let maltaGray = UIColor(red: 0.78, green: 0.78, blue: 0.80, alpha: 1)
    private static let fallbackBlue = UIColor(red: 0.22, green: 0.34, blue: 0.52, alpha: 1)

    static func render(_ design: FlagDesign, size: CGSize, scale: CGFloat) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = scale
        format.opaque = true
        return UIGraphicsImageRenderer(size: size, format: format).image { rendererContext in
            draw(design, in: rendererContext.cgContext, size: size)
        }
    }

    private static func draw(_ design: FlagDesign, in ctx: CGContext, size: CGSize) {
        switch design {
        case .horizontal(let colors, let weights, let emblem):
            drawHorizontal(colors, weights: weights, in: ctx, size: size)
            drawEmblem(emblem, in: ctx, size: size)
        case .vertical(let colors, let weights, let emblem):
            drawVertical(colors, weights: weights, in: ctx, size: size)
            drawEmblem(emblem, in: ctx, size: size)
        case .hoistHorizontal(let hoist, let ratio, let stripes):
            drawHoistHorizontal(hoist: hoist, ratio: ratio, stripes: stripes, in: ctx, size: size)
        case .solid(let color, let emblem):
            fillRect(CGRect(origin: .zero, size: size), color: color, in: ctx)
            drawEmblem(emblem, in: ctx, size: size)
        case .greece:
            drawGreece(in: ctx, size: size)
        case .dominican:
            drawDominican(in: ctx, size: size)
        case .seychelles:
            drawSeychelles(in: ctx, size: size)
        case .tanzania:
            drawTanzania(in: ctx, size: size)
        case .capeVerde:
            drawCapeVerde(in: ctx, size: size)
        case .georgia:
            drawGeorgia(in: ctx, size: size)
        case .unitedKingdom:
            drawUnitedKingdom(in: ctx, size: size)
        case .cuba:
            drawCuba(in: ctx, size: size)
        case .jordan:
            drawJordan(in: ctx, size: size)
        case .jamaica:
            drawJamaica(in: ctx, size: size)
        case .qatar:
            drawQatar(in: ctx, size: size)
        case .maldives:
            drawMaldives(in: ctx, size: size)
        case .sriLanka:
            drawSriLanka(in: ctx, size: size)
        case .unitedStates:
            drawUnitedStates(in: ctx, size: size)
        case .sweden:
            drawSweden(in: ctx, size: size)
        case .caribbean:
            drawCaribbean(in: ctx, size: size)
        case .bahrain:
            drawBahrain(in: ctx, size: size)
        case .brazil:
            drawBrazil(in: ctx, size: size)
        case .fallback:
            drawFallback(in: ctx, size: size)
        }
    }

    private static func drawHorizontal(
        _ colors: [UIColor],
        weights: [CGFloat]?,
        in ctx: CGContext,
        size: CGSize
    ) {
        let resolved = weights ?? Array(repeating: 1, count: colors.count)
        let total = max(1, resolved.reduce(0, +))
        var y: CGFloat = 0
        for (index, color) in colors.enumerated() {
            let h = size.height * resolved[index] / total
            fillRect(CGRect(x: 0, y: y, width: size.width, height: h + 0.5), color: color, in: ctx)
            y += h
        }
    }

    private static func drawVertical(
        _ colors: [UIColor],
        weights: [CGFloat]?,
        in ctx: CGContext,
        size: CGSize
    ) {
        let resolved = weights ?? Array(repeating: 1, count: colors.count)
        let total = max(1, resolved.reduce(0, +))
        var x: CGFloat = 0
        for (index, color) in colors.enumerated() {
            let w = size.width * resolved[index] / total
            fillRect(CGRect(x: x, y: 0, width: w + 0.5, height: size.height), color: color, in: ctx)
            x += w
        }
    }

    private static func drawHoistHorizontal(
        hoist: UIColor,
        ratio: CGFloat,
        stripes: [UIColor],
        in ctx: CGContext,
        size: CGSize
    ) {
        drawHorizontal(stripes, weights: nil, in: ctx, size: size)
        fillRect(CGRect(x: 0, y: 0, width: size.width * ratio, height: size.height), color: hoist, in: ctx)
    }

    private static func drawEmblem(
        _ emblem: FlagDesign.FlagEmblem,
        in ctx: CGContext,
        size: CGSize
    ) {
        switch emblem {
        case .none:
            return
        case .goldDot:
            fillCircle(center: CGPoint(x: size.width * 0.5, y: size.height * 0.5), radius: size.height * 0.12, color: gold, in: ctx)
        case .whiteCrescentStar(let bg):
            drawCrescent(center: CGPoint(x: size.width * 0.44, y: size.height * 0.5), radius: size.height * 0.24, foreground: .white, cutout: bg, in: ctx)
            fillCircle(center: CGPoint(x: size.width * 0.64, y: size.height * 0.5), radius: size.height * 0.08, color: .white, in: ctx)
        case .redCircleCrescent:
            fillCircle(center: CGPoint(x: size.width * 0.5, y: size.height * 0.5), radius: size.height * 0.26, color: .white, in: ctx)
            drawCrescent(center: CGPoint(x: size.width * 0.49, y: size.height * 0.5), radius: size.height * 0.16, foreground: red, cutout: .white, in: ctx)
        case .copperIsland:
            let rect = CGRect(x: size.width * 0.30, y: size.height * 0.34, width: size.width * 0.40, height: size.height * 0.26)
            fillEllipse(rect, color: orange, in: ctx)
            fillRect(CGRect(x: size.width * 0.34, y: size.height * 0.68, width: size.width * 0.32, height: size.height * 0.09), color: darkGreen, in: ctx)
        case .greenStar:
            drawStar(center: CGPoint(x: size.width * 0.5, y: size.height * 0.5), radius: size.height * 0.20, color: darkGreen, in: ctx)
        case .goldStar:
            drawStar(center: CGPoint(x: size.width * 0.5, y: size.height * 0.5), radius: size.height * 0.24, color: yellow, in: ctx)
        case .blackEagle:
            let eagle = CGRect(x: size.width * 0.34, y: size.height * 0.26, width: size.width * 0.32, height: size.height * 0.48)
            fillEllipse(eagle, color: black, in: ctx)
        case .goldBorderEmblem:
            let border = CGRect(origin: .zero, size: size).insetBy(dx: 1, dy: 1)
            strokeRect(border, color: gold, lineWidth: 1.4, in: ctx)
            fillCircle(center: CGPoint(x: size.width * 0.5, y: size.height * 0.5), radius: size.height * 0.18, color: gold, in: ctx)
        case .maltaCross:
            let cx = size.width * 0.22
            let cy = size.height * 0.26
            let arm = size.height * 0.16
            fillRect(CGRect(x: cx - arm * 0.25, y: cy - arm * 0.5, width: arm * 0.5, height: arm), color: maltaGray, in: ctx)
            fillRect(CGRect(x: cx - arm * 0.5, y: cy - arm * 0.25, width: arm, height: arm * 0.5), color: maltaGray, in: ctx)
        case .croatiaShield:
            let shield = CGRect(x: size.width * 0.39, y: size.height * 0.31, width: size.width * 0.22, height: size.height * 0.36)
            fillRect(shield, color: red, in: ctx)
            fillRect(CGRect(x: shield.midX, y: shield.minY, width: shield.width * 0.5, height: shield.height * 0.5), color: .white, in: ctx)
            fillRect(CGRect(x: shield.minX, y: shield.midY, width: shield.width * 0.5, height: shield.height * 0.5), color: .white, in: ctx)
        case .kenyaShield:
            let shield = CGRect(x: size.width * 0.40, y: size.height * 0.25, width: size.width * 0.20, height: size.height * 0.50)
            fillEllipse(shield, color: red, in: ctx)
            fillRect(CGRect(x: size.width * 0.47, y: size.height * 0.30, width: size.width * 0.06, height: size.height * 0.40), color: black, in: ctx)
        case .portugalShield:
            fillCircle(center: CGPoint(x: size.width * 0.40, y: size.height * 0.50), radius: size.height * 0.18, color: yellow, in: ctx)
            fillCircle(center: CGPoint(x: size.width * 0.40, y: size.height * 0.50), radius: size.height * 0.10, color: red, in: ctx)
        }
    }

    private static func drawGreece(in ctx: CGContext, size: CGSize) {
        let stripes: [UIColor] = [blue, .white, blue, .white, blue, .white, blue, .white, blue]
        drawHorizontal(stripes, weights: nil, in: ctx, size: size)
        let cantonSize = size.height * (5.0 / 9.0)
        fillRect(CGRect(x: 0, y: 0, width: cantonSize, height: cantonSize), color: blue, in: ctx)
        let bar = cantonSize * 0.22
        fillRect(CGRect(x: (cantonSize - bar) * 0.5, y: 0, width: bar, height: cantonSize), color: .white, in: ctx)
        fillRect(CGRect(x: 0, y: (cantonSize - bar) * 0.5, width: cantonSize, height: bar), color: .white, in: ctx)
    }

    private static func drawDominican(in ctx: CGContext, size: CGSize) {
        let halfW = size.width * 0.5
        let halfH = size.height * 0.5
        fillRect(CGRect(x: 0, y: 0, width: halfW, height: halfH), color: navy, in: ctx)
        fillRect(CGRect(x: halfW, y: 0, width: halfW, height: halfH), color: red, in: ctx)
        fillRect(CGRect(x: 0, y: halfH, width: halfW, height: halfH), color: red, in: ctx)
        fillRect(CGRect(x: halfW, y: halfH, width: halfW, height: halfH), color: navy, in: ctx)
        let cross = size.height * 0.22
        fillRect(CGRect(x: halfW - cross * 0.5, y: 0, width: cross, height: size.height), color: .white, in: ctx)
        fillRect(CGRect(x: 0, y: halfH - cross * 0.5, width: size.width, height: cross), color: .white, in: ctx)
        fillCircle(center: CGPoint(x: halfW, y: halfH), radius: cross * 0.42, color: green, in: ctx)
    }

    private static func drawSeychelles(in ctx: CGContext, size: CGSize) {
        let origin = CGPoint(x: 0, y: size.height)
        fillTriangle(origin, CGPoint(x: 0, y: 0), CGPoint(x: size.width * 0.34, y: 0), color: blue, in: ctx)
        fillTriangle(origin, CGPoint(x: size.width * 0.34, y: 0), CGPoint(x: size.width * 0.68, y: 0), color: yellow, in: ctx)
        fillTriangle(origin, CGPoint(x: size.width * 0.68, y: 0), CGPoint(x: size.width, y: 0), color: red, in: ctx)
        fillTriangle(origin, CGPoint(x: size.width, y: 0), CGPoint(x: size.width, y: size.height * 0.35), color: red, in: ctx)
        fillTriangle(origin, CGPoint(x: size.width, y: size.height * 0.35), CGPoint(x: size.width, y: size.height * 0.68), color: .white, in: ctx)
        fillTriangle(origin, CGPoint(x: size.width, y: size.height * 0.68), CGPoint(x: size.width, y: size.height), color: green, in: ctx)
    }

    private static func drawTanzania(in ctx: CGContext, size: CGSize) {
        fillTriangle(.zero, CGPoint(x: size.width, y: 0), CGPoint(x: 0, y: size.height), color: green, in: ctx)
        fillTriangle(CGPoint(x: size.width, y: 0), CGPoint(x: size.width, y: size.height), CGPoint(x: 0, y: size.height), color: skyBlue, in: ctx)
        let start = CGPoint(x: -2, y: size.height + 2)
        let end = CGPoint(x: size.width + 2, y: -2)
        strokeLine(from: start, to: end, color: yellow, lineWidth: size.height * 0.38, in: ctx)
        strokeLine(from: start, to: end, color: black, lineWidth: size.height * 0.24, in: ctx)
    }

    private static func drawCapeVerde(in ctx: CGContext, size: CGSize) {
        drawHorizontal([navy, .white, red, .white, navy], weights: [6, 1, 1, 1, 3], in: ctx, size: size)
        let center = CGPoint(x: size.width * 0.38, y: size.height * 0.62)
        let ring = CGRect(
            x: center.x - size.height * 0.2,
            y: center.y - size.height * 0.2,
            width: size.height * 0.4,
            height: size.height * 0.4
        )
        ctx.saveGState()
        ctx.setStrokeColor(yellow.cgColor)
        ctx.setLineWidth(1.2)
        ctx.setLineDash(phase: 0, lengths: [1.5, 1.5])
        ctx.strokeEllipse(in: ring)
        ctx.restoreGState()
    }

    private static func drawGeorgia(in ctx: CGContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: .white, in: ctx)
        let bar = size.height * 0.22
        fillRect(CGRect(x: (size.width - bar) * 0.5, y: 0, width: bar, height: size.height), color: red, in: ctx)
        fillRect(CGRect(x: 0, y: (size.height - bar) * 0.5, width: size.width, height: bar), color: red, in: ctx)
        let offsets: [(CGFloat, CGFloat)] = [(0.22, 0.22), (0.78, 0.22), (0.22, 0.78), (0.78, 0.78)]
        let dot = size.height * 0.08
        for (ox, oy) in offsets {
            fillCircle(center: CGPoint(x: size.width * ox, y: size.height * oy), radius: dot, color: red, in: ctx)
        }
    }

    private static func drawUnitedKingdom(in ctx: CGContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: navy, in: ctx)
        strokeCrossX(size: size, color: .white, lineWidth: size.height * 0.22, in: ctx)
        strokeCrossX(size: size, color: red, lineWidth: size.height * 0.10, in: ctx)
        let whiteCross = size.height * 0.30
        let redCross = size.height * 0.18
        fillRect(CGRect(x: (size.width - whiteCross) * 0.5, y: 0, width: whiteCross, height: size.height), color: .white, in: ctx)
        fillRect(CGRect(x: 0, y: (size.height - whiteCross) * 0.5, width: size.width, height: whiteCross), color: .white, in: ctx)
        fillRect(CGRect(x: (size.width - redCross) * 0.5, y: 0, width: redCross, height: size.height), color: red, in: ctx)
        fillRect(CGRect(x: 0, y: (size.height - redCross) * 0.5, width: size.width, height: redCross), color: red, in: ctx)
    }

    private static func drawCuba(in ctx: CGContext, size: CGSize) {
        drawHorizontal([blue, .white, blue, .white, blue], weights: nil, in: ctx, size: size)
        fillTriangle(.zero, CGPoint(x: size.width * 0.45, y: size.height * 0.5), CGPoint(x: 0, y: size.height), color: red, in: ctx)
        fillCircle(center: CGPoint(x: size.width * 0.16, y: size.height * 0.5), radius: size.height * 0.09, color: .white, in: ctx)
    }

    private static func drawJordan(in ctx: CGContext, size: CGSize) {
        drawHorizontal([black, .white, darkGreen], weights: nil, in: ctx, size: size)
        fillTriangle(.zero, CGPoint(x: size.width * 0.45, y: size.height * 0.5), CGPoint(x: 0, y: size.height), color: red, in: ctx)
        fillCircle(center: CGPoint(x: size.width * 0.15, y: size.height * 0.5), radius: size.height * 0.07, color: .white, in: ctx)
    }

    private static func drawJamaica(in ctx: CGContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: darkGreen, in: ctx)
        fillTriangle(.zero, CGPoint(x: size.width * 0.5, y: size.height * 0.5), CGPoint(x: 0, y: size.height), color: black, in: ctx)
        fillTriangle(CGPoint(x: size.width, y: 0), CGPoint(x: size.width * 0.5, y: size.height * 0.5), CGPoint(x: size.width, y: size.height), color: black, in: ctx)
        strokeCrossX(size: size, color: yellow, lineWidth: size.height * 0.18, in: ctx)
    }

    private static func drawQatar(in ctx: CGContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: maroon, in: ctx)
        fillRect(CGRect(x: 0, y: 0, width: size.width * 0.30, height: size.height), color: .white, in: ctx)
    }

    private static func drawMaldives(in ctx: CGContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: red, in: ctx)
        let inset = CGRect(
            x: size.width * 0.18,
            y: size.height * 0.22,
            width: size.width * 0.64,
            height: size.height * 0.56
        )
        fillRect(inset, color: darkGreen, in: ctx)
        drawCrescent(center: CGPoint(x: size.width * 0.52, y: size.height * 0.5), radius: size.height * 0.18, foreground: .white, cutout: darkGreen, in: ctx)
    }

    private static func drawSriLanka(in ctx: CGContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: yellow, in: ctx)
        let pad = size.height * 0.10
        fillRect(CGRect(x: pad, y: pad, width: size.width * 0.13, height: size.height - pad * 2), color: darkGreen, in: ctx)
        fillRect(CGRect(x: pad + size.width * 0.13, y: pad, width: size.width * 0.13, height: size.height - pad * 2), color: orange, in: ctx)
        let maroonX = pad * 2 + size.width * 0.26
        fillRect(CGRect(x: maroonX, y: pad, width: size.width - maroonX - pad, height: size.height - pad * 2), color: maroon, in: ctx)
        fillCircle(center: CGPoint(x: maroonX + (size.width - maroonX - pad) * 0.5, y: size.height * 0.5), radius: size.height * 0.14, color: yellow, in: ctx)
    }

    private static func drawUnitedStates(in ctx: CGContext, size: CGSize) {
        let stripes: [UIColor] = [red, .white, red, .white, red, .white, red]
        drawHorizontal(stripes, weights: nil, in: ctx, size: size)
        let canton = CGRect(x: 0, y: 0, width: size.width * 0.44, height: size.height * (4.0 / 7.0))
        fillRect(canton, color: navy, in: ctx)
        drawUnitedStatesStars(in: canton, ctx: ctx)
    }

    private static func drawUnitedStatesStars(in canton: CGRect, ctx: CGContext) {
        let offsets: [(CGFloat, CGFloat)] = [
            (0.24, 0.28), (0.50, 0.28), (0.76, 0.28),
            (0.24, 0.72), (0.50, 0.72), (0.76, 0.72),
        ]
        let radius = max(0.55, canton.height * 0.11)
        for (ox, oy) in offsets {
            let point = CGPoint(x: canton.width * ox, y: canton.height * oy)
            fillCircle(center: point, radius: radius, color: .white, in: ctx)
        }
    }

    private static func drawSweden(in ctx: CGContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: blue, in: ctx)
        let bar = size.height * 0.22
        fillRect(CGRect(x: size.width * 0.28, y: 0, width: bar, height: size.height), color: yellow, in: ctx)
        fillRect(CGRect(x: 0, y: (size.height - bar) * 0.5, width: size.width, height: bar), color: yellow, in: ctx)
    }

    private static func drawCaribbean(in ctx: CGContext, size: CGSize) {
        drawHorizontal([skyBlue, blue], weights: nil, in: ctx, size: size)
        let center = CGPoint(x: size.width * 0.5, y: size.height * 0.5)
        fillCircle(center: center, radius: size.height * 0.24, color: yellow, in: ctx)
    }

    private static func drawBahrain(in ctx: CGContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: red, in: ctx)
        let hoistWidth = size.width * 0.26
        let tipX = size.width * 0.40
        fillRect(CGRect(x: 0, y: 0, width: hoistWidth, height: size.height), color: .white, in: ctx)
        let toothCount = 5
        let toothHeight = size.height / CGFloat(toothCount)
        for index in 0..<toothCount {
            let topY = CGFloat(index) * toothHeight
            let midY = topY + toothHeight * 0.5
            let bottomY = topY + toothHeight
            fillTriangle(
                CGPoint(x: hoistWidth, y: topY),
                CGPoint(x: tipX, y: midY),
                CGPoint(x: hoistWidth, y: bottomY),
                color: .white,
                in: ctx
            )
        }
    }

    private static func drawBrazil(in ctx: CGContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: green, in: ctx)
        let diamond = CGRect(
            x: size.width * 0.12,
            y: size.height * 0.12,
            width: size.width * 0.76,
            height: size.height * 0.76
        )
        fillDiamond(in: diamond, color: yellow, ctx: ctx)
        let center = CGPoint(x: size.width * 0.5, y: size.height * 0.5)
        let globeRadius = size.height * 0.21
        fillCircle(center: center, radius: globeRadius, color: navy, in: ctx)
        strokeLine(
            from: CGPoint(x: center.x - globeRadius * 0.85, y: center.y - globeRadius * 0.12),
            to: CGPoint(x: center.x + globeRadius * 0.85, y: center.y + globeRadius * 0.18),
            color: .white,
            lineWidth: max(0.8, size.height * 0.07),
            in: ctx
        )
    }

    private static func fillDiamond(in rect: CGRect, color: UIColor, ctx: CGContext) {
        ctx.setFillColor(color.cgColor)
        ctx.beginPath()
        ctx.move(to: CGPoint(x: rect.midX, y: rect.minY))
        ctx.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        ctx.addLine(to: CGPoint(x: rect.midX, y: rect.maxY))
        ctx.addLine(to: CGPoint(x: rect.minX, y: rect.midY))
        ctx.closePath()
        ctx.fillPath()
    }

    private static func drawFallback(in ctx: CGContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: fallbackBlue, in: ctx)
        let globe = CGRect(x: size.width * 0.24, y: size.height * 0.18, width: size.width * 0.52, height: size.height * 0.64)
        ctx.setStrokeColor(UIColor.white.withAlphaComponent(0.75).cgColor)
        ctx.setLineWidth(1)
        ctx.strokeEllipse(in: globe)
    }

    private static func fillRect(_ rect: CGRect, color: UIColor, in ctx: CGContext) {
        ctx.setFillColor(color.cgColor)
        ctx.fill(rect)
    }

    private static func strokeRect(_ rect: CGRect, color: UIColor, lineWidth: CGFloat, in ctx: CGContext) {
        ctx.setStrokeColor(color.cgColor)
        ctx.setLineWidth(lineWidth)
        ctx.stroke(rect)
    }

    private static func fillEllipse(_ rect: CGRect, color: UIColor, in ctx: CGContext) {
        ctx.setFillColor(color.cgColor)
        ctx.fillEllipse(in: rect)
    }

    private static func fillCircle(center: CGPoint, radius: CGFloat, color: UIColor, in ctx: CGContext) {
        let rect = CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2)
        fillEllipse(rect, color: color, in: ctx)
    }

    private static func fillTriangle(
        _ a: CGPoint,
        _ b: CGPoint,
        _ c: CGPoint,
        color: UIColor,
        in ctx: CGContext
    ) {
        ctx.setFillColor(color.cgColor)
        ctx.beginPath()
        ctx.move(to: a)
        ctx.addLine(to: b)
        ctx.addLine(to: c)
        ctx.closePath()
        ctx.fillPath()
    }

    private static func strokeLine(
        from start: CGPoint,
        to end: CGPoint,
        color: UIColor,
        lineWidth: CGFloat,
        in ctx: CGContext
    ) {
        ctx.setStrokeColor(color.cgColor)
        ctx.setLineWidth(lineWidth)
        ctx.beginPath()
        ctx.move(to: start)
        ctx.addLine(to: end)
        ctx.strokePath()
    }

    private static func strokeCrossX(size: CGSize, color: UIColor, lineWidth: CGFloat, in ctx: CGContext) {
        ctx.setStrokeColor(color.cgColor)
        ctx.setLineWidth(lineWidth)
        ctx.beginPath()
        ctx.move(to: .zero)
        ctx.addLine(to: CGPoint(x: size.width, y: size.height))
        ctx.move(to: CGPoint(x: size.width, y: 0))
        ctx.addLine(to: CGPoint(x: 0, y: size.height))
        ctx.strokePath()
    }

    private static func drawCrescent(
        center: CGPoint,
        radius: CGFloat,
        foreground: UIColor,
        cutout: UIColor,
        in ctx: CGContext
    ) {
        fillCircle(center: center, radius: radius, color: foreground, in: ctx)
        fillCircle(
            center: CGPoint(x: center.x + radius * 0.34, y: center.y),
            radius: radius * 0.80,
            color: cutout,
            in: ctx
        )
    }

    private static func drawStar(
        center: CGPoint,
        radius: CGFloat,
        color: UIColor,
        in ctx: CGContext
    ) {
        ctx.setFillColor(color.cgColor)
        ctx.beginPath()
        let inner = radius * 0.42
        for index in 0..<10 {
            let point = starVertex(index: index, center: center, outerRadius: radius, innerRadius: inner)
            appendPoint(point, index: index, in: ctx)
        }
        ctx.closePath()
        ctx.fillPath()
    }

    private static func starVertex(
        index: Int,
        center: CGPoint,
        outerRadius: CGFloat,
        innerRadius: CGFloat
    ) -> CGPoint {
        let angle = (Double(index) * .pi / 5.0) - (.pi / 2.0)
        let r = index.isMultiple(of: 2) ? outerRadius : innerRadius
        return CGPoint(x: center.x + CGFloat(cos(angle)) * r, y: center.y + CGFloat(sin(angle)) * r)
    }

    private static func appendPoint(_ point: CGPoint, index: Int, in ctx: CGContext) {
        if index == 0 {
            ctx.move(to: point)
            return
        }
        ctx.addLine(to: point)
    }
}
