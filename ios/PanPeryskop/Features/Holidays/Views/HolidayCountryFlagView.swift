import SwiftUI

struct HolidayCountryFlagView: View, Equatable {
    enum Style: Equatable, Hashable, Sendable {
        case circle
        case roundedRect
    }

    let country: String
    let style: Style

    private static let circleSize: CGFloat = 22
    private static let rectWidth: CGFloat = 14
    private static let rectHeight: CGFloat = 10
    private static let rectCornerRadius: CGFloat = 2

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.country == rhs.country && lhs.style == rhs.style
    }

    private var design: FlagDesign {
        FlagDesign.resolve(for: country)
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
        flagCanvas
            .frame(width: Self.circleSize, height: Self.circleSize)
            .clipShape(Circle())
            .overlay(Circle().stroke(Color.white.opacity(0.85), lineWidth: 1.25))
            .shadow(color: .black.opacity(0.28), radius: 2, x: 0, y: 1)
            .accessibilityHidden(true)
    }

    private var roundedRectFlag: some View {
        let shape = RoundedRectangle(cornerRadius: Self.rectCornerRadius, style: .continuous)
        return flagCanvas
            .frame(width: Self.rectWidth, height: Self.rectHeight)
            .clipShape(shape)
            .overlay(shape.stroke(Color.primary.opacity(0.16), lineWidth: 0.5))
            .accessibilityHidden(true)
    }

    private var flagCanvas: some View {
        Canvas { context, size in
            FlagRenderer.draw(design, in: &context, size: size)
        }
    }
}

private enum FlagDesign {
    case horizontal([Color], weights: [CGFloat]? = nil, emblem: FlagEmblem = .none)
    case vertical([Color], weights: [CGFloat]? = nil, emblem: FlagEmblem = .none)
    case hoistHorizontal(hoist: Color, hoistRatio: CGFloat, stripes: [Color])
    case solid(Color, emblem: FlagEmblem)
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
    case fallback

    enum FlagEmblem {
        case none
        case goldDot
        case whiteCrescentStar(Color)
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

    private static let red = Color(red: 0.82, green: 0.08, blue: 0.16)
    private static let darkRed = Color(red: 0.65, green: 0.06, blue: 0.14)
    private static let maroon = Color(red: 0.54, green: 0.08, blue: 0.22)
    private static let white = Color.white
    private static let black = Color(red: 0.09, green: 0.09, blue: 0.10)
    private static let blue = Color(red: 0.05, green: 0.30, blue: 0.68)
    private static let navy = Color(red: 0.04, green: 0.16, blue: 0.44)
    private static let skyBlue = Color(red: 0.12, green: 0.62, blue: 0.86)
    private static let green = Color(red: 0.04, green: 0.50, blue: 0.26)
    private static let darkGreen = Color(red: 0.02, green: 0.38, blue: 0.20)
    private static let yellow = Color(red: 0.98, green: 0.80, blue: 0.08)
    private static let orange = Color(red: 0.94, green: 0.52, blue: 0.08)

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
    ]
}

private enum FlagRenderer {
    private static let red = Color(red: 0.82, green: 0.08, blue: 0.16)
    private static let navy = Color(red: 0.04, green: 0.16, blue: 0.44)
    private static let blue = Color(red: 0.05, green: 0.30, blue: 0.68)
    private static let skyBlue = Color(red: 0.12, green: 0.62, blue: 0.86)
    private static let green = Color(red: 0.04, green: 0.50, blue: 0.26)
    private static let darkGreen = Color(red: 0.02, green: 0.38, blue: 0.20)
    private static let yellow = Color(red: 0.98, green: 0.80, blue: 0.08)
    private static let gold = Color(red: 0.86, green: 0.66, blue: 0.14)
    private static let maroon = Color(red: 0.54, green: 0.08, blue: 0.22)
    private static let orange = Color(red: 0.94, green: 0.52, blue: 0.08)
    private static let black = Color(red: 0.09, green: 0.09, blue: 0.10)

    static func draw(_ design: FlagDesign, in context: inout GraphicsContext, size: CGSize) {
        switch design {
        case .horizontal(let colors, let weights, let emblem):
            drawHorizontal(colors, weights: weights, in: &context, size: size)
            drawEmblem(emblem, in: &context, size: size)
        case .vertical(let colors, let weights, let emblem):
            drawVertical(colors, weights: weights, in: &context, size: size)
            drawEmblem(emblem, in: &context, size: size)
        case .hoistHorizontal(let hoist, let ratio, let stripes):
            drawHoistHorizontal(hoist: hoist, ratio: ratio, stripes: stripes, in: &context, size: size)
        case .solid(let color, let emblem):
            fillRect(CGRect(origin: .zero, size: size), color: color, in: &context)
            drawEmblem(emblem, in: &context, size: size)
        case .greece:
            drawGreece(in: &context, size: size)
        case .dominican:
            drawDominican(in: &context, size: size)
        case .seychelles:
            drawSeychelles(in: &context, size: size)
        case .tanzania:
            drawTanzania(in: &context, size: size)
        case .capeVerde:
            drawCapeVerde(in: &context, size: size)
        case .georgia:
            drawGeorgia(in: &context, size: size)
        case .unitedKingdom:
            drawUnitedKingdom(in: &context, size: size)
        case .cuba:
            drawCuba(in: &context, size: size)
        case .jordan:
            drawJordan(in: &context, size: size)
        case .jamaica:
            drawJamaica(in: &context, size: size)
        case .qatar:
            drawQatar(in: &context, size: size)
        case .maldives:
            drawMaldives(in: &context, size: size)
        case .sriLanka:
            drawSriLanka(in: &context, size: size)
        case .fallback:
            drawFallback(in: &context, size: size)
        }
    }

    private static func drawHorizontal(
        _ colors: [Color],
        weights: [CGFloat]?,
        in context: inout GraphicsContext,
        size: CGSize
    ) {
        let resolved = weights ?? Array(repeating: 1, count: colors.count)
        let total = max(1, resolved.reduce(0, +))
        var y: CGFloat = 0
        for (index, color) in colors.enumerated() {
            let h = size.height * resolved[index] / total
            fillRect(CGRect(x: 0, y: y, width: size.width, height: h + 0.5), color: color, in: &context)
            y += h
        }
    }

    private static func drawVertical(
        _ colors: [Color],
        weights: [CGFloat]?,
        in context: inout GraphicsContext,
        size: CGSize
    ) {
        let resolved = weights ?? Array(repeating: 1, count: colors.count)
        let total = max(1, resolved.reduce(0, +))
        var x: CGFloat = 0
        for (index, color) in colors.enumerated() {
            let w = size.width * resolved[index] / total
            fillRect(CGRect(x: x, y: 0, width: w + 0.5, height: size.height), color: color, in: &context)
            x += w
        }
    }

    private static func drawHoistHorizontal(
        hoist: Color,
        ratio: CGFloat,
        stripes: [Color],
        in context: inout GraphicsContext,
        size: CGSize
    ) {
        drawHorizontal(stripes, weights: nil, in: &context, size: size)
        fillRect(CGRect(x: 0, y: 0, width: size.width * ratio, height: size.height), color: hoist, in: &context)
    }

    private static func drawEmblem(
        _ emblem: FlagDesign.FlagEmblem,
        in context: inout GraphicsContext,
        size: CGSize
    ) {
        switch emblem {
        case .none:
            return
        case .goldDot:
            fillCircle(center: CGPoint(x: size.width * 0.5, y: size.height * 0.5), radius: size.height * 0.12, color: gold, in: &context)
        case .whiteCrescentStar(let bg):
            drawCrescent(center: CGPoint(x: size.width * 0.44, y: size.height * 0.5), radius: size.height * 0.24, foreground: .white, cutout: bg, in: &context)
            fillCircle(center: CGPoint(x: size.width * 0.64, y: size.height * 0.5), radius: size.height * 0.08, color: .white, in: &context)
        case .redCircleCrescent:
            fillCircle(center: CGPoint(x: size.width * 0.5, y: size.height * 0.5), radius: size.height * 0.26, color: .white, in: &context)
            drawCrescent(center: CGPoint(x: size.width * 0.49, y: size.height * 0.5), radius: size.height * 0.16, foreground: red, cutout: .white, in: &context)
        case .copperIsland:
            let rect = CGRect(x: size.width * 0.30, y: size.height * 0.34, width: size.width * 0.40, height: size.height * 0.26)
            context.fill(Path(ellipseIn: rect), with: .color(orange))
            fillRect(CGRect(x: size.width * 0.34, y: size.height * 0.68, width: size.width * 0.32, height: size.height * 0.09), color: darkGreen, in: &context)
        case .greenStar:
            drawStar(center: CGPoint(x: size.width * 0.5, y: size.height * 0.5), radius: size.height * 0.20, color: darkGreen, in: &context)
        case .goldStar:
            drawStar(center: CGPoint(x: size.width * 0.5, y: size.height * 0.5), radius: size.height * 0.24, color: yellow, in: &context)
        case .blackEagle:
            let eagle = CGRect(x: size.width * 0.34, y: size.height * 0.26, width: size.width * 0.32, height: size.height * 0.48)
            context.fill(Path(ellipseIn: eagle), with: .color(black))
        case .goldBorderEmblem:
            let border = CGRect(origin: .zero, size: size).insetBy(dx: 1, dy: 1)
            context.stroke(Path(border), with: .color(gold), lineWidth: 1.4)
            fillCircle(center: CGPoint(x: size.width * 0.5, y: size.height * 0.5), radius: size.height * 0.18, color: gold, in: &context)
        case .maltaCross:
            let cx = size.width * 0.22
            let cy = size.height * 0.26
            let arm = size.height * 0.16
            fillRect(CGRect(x: cx - arm * 0.25, y: cy - arm * 0.5, width: arm * 0.5, height: arm), color: Color(.systemGray3), in: &context)
            fillRect(CGRect(x: cx - arm * 0.5, y: cy - arm * 0.25, width: arm, height: arm * 0.5), color: Color(.systemGray3), in: &context)
        case .croatiaShield:
            let shield = CGRect(x: size.width * 0.39, y: size.height * 0.31, width: size.width * 0.22, height: size.height * 0.36)
            fillRect(shield, color: red, in: &context)
            fillRect(CGRect(x: shield.midX, y: shield.minY, width: shield.width * 0.5, height: shield.height * 0.5), color: .white, in: &context)
            fillRect(CGRect(x: shield.minX, y: shield.midY, width: shield.width * 0.5, height: shield.height * 0.5), color: .white, in: &context)
        case .kenyaShield:
            let shield = CGRect(x: size.width * 0.40, y: size.height * 0.25, width: size.width * 0.20, height: size.height * 0.50)
            context.fill(Path(ellipseIn: shield), with: .color(red))
            fillRect(CGRect(x: size.width * 0.47, y: size.height * 0.30, width: size.width * 0.06, height: size.height * 0.40), color: black, in: &context)
        case .portugalShield:
            fillCircle(center: CGPoint(x: size.width * 0.40, y: size.height * 0.50), radius: size.height * 0.18, color: yellow, in: &context)
            fillCircle(center: CGPoint(x: size.width * 0.40, y: size.height * 0.50), radius: size.height * 0.10, color: red, in: &context)
        }
    }

    private static func drawGreece(in context: inout GraphicsContext, size: CGSize) {
        let stripes: [Color] = [blue, .white, blue, .white, blue, .white, blue, .white, blue]
        drawHorizontal(stripes, weights: nil, in: &context, size: size)
        let cantonSize = size.height * (5.0 / 9.0)
        fillRect(CGRect(x: 0, y: 0, width: cantonSize, height: cantonSize), color: blue, in: &context)
        let bar = cantonSize * 0.22
        fillRect(CGRect(x: (cantonSize - bar) * 0.5, y: 0, width: bar, height: cantonSize), color: .white, in: &context)
        fillRect(CGRect(x: 0, y: (cantonSize - bar) * 0.5, width: cantonSize, height: bar), color: .white, in: &context)
    }

    private static func drawDominican(in context: inout GraphicsContext, size: CGSize) {
        let halfW = size.width * 0.5
        let halfH = size.height * 0.5
        fillRect(CGRect(x: 0, y: 0, width: halfW, height: halfH), color: navy, in: &context)
        fillRect(CGRect(x: halfW, y: 0, width: halfW, height: halfH), color: red, in: &context)
        fillRect(CGRect(x: 0, y: halfH, width: halfW, height: halfH), color: red, in: &context)
        fillRect(CGRect(x: halfW, y: halfH, width: halfW, height: halfH), color: navy, in: &context)
        let cross = size.height * 0.22
        fillRect(CGRect(x: halfW - cross * 0.5, y: 0, width: cross, height: size.height), color: .white, in: &context)
        fillRect(CGRect(x: 0, y: halfH - cross * 0.5, width: size.width, height: cross), color: .white, in: &context)
        fillCircle(center: CGPoint(x: halfW, y: halfH), radius: cross * 0.42, color: green, in: &context)
    }

    private static func drawSeychelles(in context: inout GraphicsContext, size: CGSize) {
        let origin = CGPoint(x: 0, y: size.height)
        fillTriangle(origin, CGPoint(x: 0, y: 0), CGPoint(x: size.width * 0.34, y: 0), color: blue, in: &context)
        fillTriangle(origin, CGPoint(x: size.width * 0.34, y: 0), CGPoint(x: size.width * 0.68, y: 0), color: yellow, in: &context)
        fillTriangle(origin, CGPoint(x: size.width * 0.68, y: 0), CGPoint(x: size.width, y: 0), color: red, in: &context)
        fillTriangle(origin, CGPoint(x: size.width, y: 0), CGPoint(x: size.width, y: size.height * 0.35), color: red, in: &context)
        fillTriangle(origin, CGPoint(x: size.width, y: size.height * 0.35), CGPoint(x: size.width, y: size.height * 0.68), color: .white, in: &context)
        fillTriangle(origin, CGPoint(x: size.width, y: size.height * 0.68), CGPoint(x: size.width, y: size.height), color: green, in: &context)
    }

    private static func drawTanzania(in context: inout GraphicsContext, size: CGSize) {
        fillTriangle(.zero, CGPoint(x: size.width, y: 0), CGPoint(x: 0, y: size.height), color: green, in: &context)
        fillTriangle(CGPoint(x: size.width, y: 0), CGPoint(x: size.width, y: size.height), CGPoint(x: 0, y: size.height), color: skyBlue, in: &context)
        var diag = Path()
        diag.move(to: CGPoint(x: -2, y: size.height + 2))
        diag.addLine(to: CGPoint(x: size.width + 2, y: -2))
        context.stroke(diag, with: .color(yellow), lineWidth: size.height * 0.38)
        context.stroke(diag, with: .color(black), lineWidth: size.height * 0.24)
    }

    private static func drawCapeVerde(in context: inout GraphicsContext, size: CGSize) {
        drawHorizontal([navy, .white, red, .white, navy], weights: [6, 1, 1, 1, 3], in: &context, size: size)
        let center = CGPoint(x: size.width * 0.38, y: size.height * 0.62)
        context.stroke(
            Path(ellipseIn: CGRect(x: center.x - size.height * 0.2, y: center.y - size.height * 0.2, width: size.height * 0.4, height: size.height * 0.4)),
            with: .color(yellow),
            style: StrokeStyle(lineWidth: 1.2, dash: [1.5, 1.5])
        )
    }

    private static func drawGeorgia(in context: inout GraphicsContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: .white, in: &context)
        let bar = size.height * 0.22
        fillRect(CGRect(x: (size.width - bar) * 0.5, y: 0, width: bar, height: size.height), color: red, in: &context)
        fillRect(CGRect(x: 0, y: (size.height - bar) * 0.5, width: size.width, height: bar), color: red, in: &context)
        let offsets: [(CGFloat, CGFloat)] = [(0.22, 0.22), (0.78, 0.22), (0.22, 0.78), (0.78, 0.78)]
        let dot = size.height * 0.08
        for (ox, oy) in offsets {
            fillCircle(center: CGPoint(x: size.width * ox, y: size.height * oy), radius: dot, color: red, in: &context)
        }
    }

    private static func drawUnitedKingdom(in context: inout GraphicsContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: navy, in: &context)
        var xPath = Path()
        xPath.move(to: .zero)
        xPath.addLine(to: CGPoint(x: size.width, y: size.height))
        xPath.move(to: CGPoint(x: size.width, y: 0))
        xPath.addLine(to: CGPoint(x: 0, y: size.height))
        context.stroke(xPath, with: .color(.white), lineWidth: size.height * 0.22)
        context.stroke(xPath, with: .color(red), lineWidth: size.height * 0.10)
        let whiteCross = size.height * 0.30
        let redCross = size.height * 0.18
        fillRect(CGRect(x: (size.width - whiteCross) * 0.5, y: 0, width: whiteCross, height: size.height), color: .white, in: &context)
        fillRect(CGRect(x: 0, y: (size.height - whiteCross) * 0.5, width: size.width, height: whiteCross), color: .white, in: &context)
        fillRect(CGRect(x: (size.width - redCross) * 0.5, y: 0, width: redCross, height: size.height), color: red, in: &context)
        fillRect(CGRect(x: 0, y: (size.height - redCross) * 0.5, width: size.width, height: redCross), color: red, in: &context)
    }

    private static func drawCuba(in context: inout GraphicsContext, size: CGSize) {
        drawHorizontal([blue, .white, blue, .white, blue], weights: nil, in: &context, size: size)
        fillTriangle(.zero, CGPoint(x: size.width * 0.45, y: size.height * 0.5), CGPoint(x: 0, y: size.height), color: red, in: &context)
        fillCircle(center: CGPoint(x: size.width * 0.16, y: size.height * 0.5), radius: size.height * 0.09, color: .white, in: &context)
    }

    private static func drawJordan(in context: inout GraphicsContext, size: CGSize) {
        drawHorizontal([black, .white, darkGreen], weights: nil, in: &context, size: size)
        fillTriangle(.zero, CGPoint(x: size.width * 0.45, y: size.height * 0.5), CGPoint(x: 0, y: size.height), color: red, in: &context)
        fillCircle(center: CGPoint(x: size.width * 0.15, y: size.height * 0.5), radius: size.height * 0.07, color: .white, in: &context)
    }

    private static func drawJamaica(in context: inout GraphicsContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: darkGreen, in: &context)
        fillTriangle(.zero, CGPoint(x: size.width * 0.5, y: size.height * 0.5), CGPoint(x: 0, y: size.height), color: black, in: &context)
        fillTriangle(CGPoint(x: size.width, y: 0), CGPoint(x: size.width * 0.5, y: size.height * 0.5), CGPoint(x: size.width, y: size.height), color: black, in: &context)
        var xPath = Path()
        xPath.move(to: .zero)
        xPath.addLine(to: CGPoint(x: size.width, y: size.height))
        xPath.move(to: CGPoint(x: size.width, y: 0))
        xPath.addLine(to: CGPoint(x: 0, y: size.height))
        context.stroke(xPath, with: .color(yellow), lineWidth: size.height * 0.18)
    }

    private static func drawQatar(in context: inout GraphicsContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: maroon, in: &context)
        fillRect(CGRect(x: 0, y: 0, width: size.width * 0.30, height: size.height), color: .white, in: &context)
    }

    private static func drawMaldives(in context: inout GraphicsContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: red, in: &context)
        let inset = CGRect(
            x: size.width * 0.18,
            y: size.height * 0.22,
            width: size.width * 0.64,
            height: size.height * 0.56
        )
        fillRect(inset, color: darkGreen, in: &context)
        drawCrescent(center: CGPoint(x: size.width * 0.52, y: size.height * 0.5), radius: size.height * 0.18, foreground: .white, cutout: darkGreen, in: &context)
    }

    private static func drawSriLanka(in context: inout GraphicsContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: yellow, in: &context)
        let pad = size.height * 0.10
        fillRect(CGRect(x: pad, y: pad, width: size.width * 0.13, height: size.height - pad * 2), color: darkGreen, in: &context)
        fillRect(CGRect(x: pad + size.width * 0.13, y: pad, width: size.width * 0.13, height: size.height - pad * 2), color: orange, in: &context)
        let maroonX = pad * 2 + size.width * 0.26
        fillRect(CGRect(x: maroonX, y: pad, width: size.width - maroonX - pad, height: size.height - pad * 2), color: maroon, in: &context)
        fillCircle(center: CGPoint(x: maroonX + (size.width - maroonX - pad) * 0.5, y: size.height * 0.5), radius: size.height * 0.14, color: yellow, in: &context)
    }

    private static func drawFallback(in context: inout GraphicsContext, size: CGSize) {
        fillRect(CGRect(origin: .zero, size: size), color: Color(red: 0.22, green: 0.34, blue: 0.52), in: &context)
        let globe = CGRect(x: size.width * 0.24, y: size.height * 0.18, width: size.width * 0.52, height: size.height * 0.64)
        context.stroke(Path(ellipseIn: globe), with: .color(.white.opacity(0.75)), lineWidth: 1)
    }

    private static func fillRect(_ rect: CGRect, color: Color, in context: inout GraphicsContext) {
        context.fill(Path(rect), with: .color(color))
    }

    private static func fillCircle(center: CGPoint, radius: CGFloat, color: Color, in context: inout GraphicsContext) {
        let rect = CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2)
        context.fill(Path(ellipseIn: rect), with: .color(color))
    }

    private static func fillTriangle(
        _ a: CGPoint,
        _ b: CGPoint,
        _ c: CGPoint,
        color: Color,
        in context: inout GraphicsContext
    ) {
        var path = Path()
        path.move(to: a)
        path.addLine(to: b)
        path.addLine(to: c)
        path.closeSubpath()
        context.fill(path, with: .color(color))
    }

    private static func drawCrescent(
        center: CGPoint,
        radius: CGFloat,
        foreground: Color,
        cutout: Color,
        in context: inout GraphicsContext
    ) {
        fillCircle(center: center, radius: radius, color: foreground, in: &context)
        fillCircle(
            center: CGPoint(x: center.x + radius * 0.34, y: center.y),
            radius: radius * 0.80,
            color: cutout,
            in: &context
        )
    }

    private static func drawStar(
        center: CGPoint,
        radius: CGFloat,
        color: Color,
        in context: inout GraphicsContext
    ) {
        var path = Path()
        let inner = radius * 0.42
        for index in 0..<10 {
            let point = starVertex(index: index, center: center, outerRadius: radius, innerRadius: inner)
            appendPathPoint(point, index: index, to: &path)
        }
        path.closeSubpath()
        context.fill(path, with: .color(color))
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

    private static func appendPathPoint(_ point: CGPoint, index: Int, to path: inout Path) {
        if index == 0 {
            path.move(to: point)
            return
        }
        path.addLine(to: point)
    }
}
