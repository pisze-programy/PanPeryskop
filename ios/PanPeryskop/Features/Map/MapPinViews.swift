import SwiftUI
import MapKit

struct ClusterBadge: View {
    let cluster: MapCluster
    let currentUserId: String?
    let onTap: () -> Void

    var body: some View {
        if cluster.count == 1, let item = cluster.items.first {
            single(item)
        } else {
            ClusterPin(count: cluster.count, oldestTimedPost: cluster.oldestTimedPost)
                .contentShape(Rectangle())
                .onTapGesture(perform: onTap)
        }
    }

    @ViewBuilder
    private func single(_ item: MapClusterItem) -> some View {
        if let post = item.post {
            SinglePostPin(post: post, currentUserId: currentUserId)
                .contentShape(Rectangle())
                .onTapGesture(perform: onTap)
        } else if let city = item.city {
            CityPinView(city: city)
                .contentShape(Rectangle())
                .onTapGesture(perform: onTap)
        }
    }
}

struct SinglePostPin: View {
    let post: Post
    let currentUserId: String?

    @State private var bounceOffset: CGFloat = 0

    private static let ttlHours: TimeInterval = AppConstants.postTTLHours

    private var isMine: Bool { currentUserId != nil && post.user_id == currentUserId }
    private var isHighlighted: Bool { !isMine }

    private func ageHours(at date: Date) -> Double {
        Double(date.timeIntervalSince1970 - TimeInterval(post.created_at) / 1000) / AppConstants.secondsPerHour
    }

    private func ringColor(at date: Date) -> Color {
        guard isHighlighted else { return .white.opacity(0.5) }
        let hours = ageHours(at: date)
        if hours > 20 { return .red }
        if hours > 12 { return .yellow }
        return .white
    }

    private func progress(at date: Date) -> Double {
        let elapsed = date.timeIntervalSince1970 - TimeInterval(post.created_at) / 1000
        return min(max(elapsed / (Self.ttlHours * AppConstants.secondsPerHour), 0), 1)
    }

    private var bounceAmount: CGFloat {
        guard !post.isRestaurant, isHighlighted else { return 0 }
        let hours = ageHours(at: Date())
        if hours > 20 { return 4 }
        if hours > 12 { return 2 }
        return 0
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            ZStack {
                ring
                    .frame(width: 52, height: 52)
                    .onAppear { restartBounce() }
                    .onDisappear { stopBounce() }
                    .onChange(of: post.id) { _, _ in restartBounce() }
                    .onChange(of: bounceAmount) { _, _ in restartBounce() }

                if let url = post.resolvedThumbURL, !post.isRestaurant {
                    // The icon sits under the photo, so a failed load still shows
                    // a pin instead of a hole. The store caches the decoded
                    // image, so a recycled pin does not re-request it.
                    fallbackIcon
                        .frame(width: 44, height: 44)
                        .clipShape(Circle())
                        .overlay {
                            RemoteImage(url: url, fadesIn: false)
                                .clipShape(Circle())
                        }
                } else {
                    fallbackIcon
                        .frame(width: 44, height: 44)
                        .clipShape(Circle())
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if post.restaurantStars > 0 { starBadge }
            }
            .offset(y: bounceOffset)
        }
    }

    /// Restaurants are evergreen: no TTL ring, only the plain backing.
    @ViewBuilder
    private var ring: some View {
        if post.isRestaurant {
            Circle().fill(Color.black.opacity(0.25))
        } else {
            TimelineView(.periodic(from: .now, by: 30)) { context in
                let progress = progress(at: context.date)
                let color = ringColor(at: context.date)
                ZStack {
                    Circle().fill(Color.black.opacity(0.25))
                    Circle().stroke(color.opacity(0.25), lineWidth: 3)
                    Circle()
                        .trim(from: progress, to: 1)
                        .stroke(color, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                }
            }
        }
    }

    private var starBadge: some View {
        HStack(spacing: 1) {
            ForEach(0..<post.restaurantStars, id: \.self) { _ in
                Image(systemName: "star.fill")
                    .font(.system(size: 8, weight: .bold))
                    // Same gray family as the card's distinction label. systemGray
                    // (not .secondary) stays readable on the dark badge capsule.
                    .foregroundColor(Color(.systemGray))
            }
        }
        .padding(.horizontal, 4)
        .padding(.vertical, 3)
        .background(Capsule().fill(Color.black.opacity(0.8)))
        .overlay(Capsule().stroke(.white, lineWidth: 1))
    }

    nonisolated static func fallbackStyle(for post: Post) -> TravelPinStyle? {
        if post.isRestaurant {
            return TravelPinStyle(icon: "fork.knife", startHex: 0xE4572E, endHex: 0x8C1D18)
        }
        if let style = post.travelPin { return style }
        if post.isRun {
            return TravelPinStyle(icon: "figure.run", startHex: 0xF29F3D, endHex: 0xB8621B)
        }
        if post.clubNight != nil {
            return TravelPinStyle(icon: "music.note", startHex: 0x5B3FD1, endHex: 0x1E1548)
        }
        return nil
    }

    nonisolated static func fallbackIconName(for post: Post) -> String {
        fallbackStyle(for: post)?.icon ?? "photo.badge.exclamationmark"
    }

    @ViewBuilder
    private var fallbackIcon: some View {
        if let style = Self.fallbackStyle(for: post) {
            gradientFallbackPin(style)
        } else {
            missingPhotoFallbackPin
        }
    }

    private func gradientFallbackPin(_ style: TravelPinStyle) -> some View {
        ZStack {
            LinearGradient(
                colors: [Color(hex: style.startHex), Color(hex: style.endHex)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            Image(systemName: style.icon)
                .font(.body)
                .foregroundColor(.white)
        }
    }

    private var missingPhotoFallbackPin: some View {
        ZStack {
            Circle().fill(Color.white.opacity(0.9))
            Image(systemName: "photo.badge.exclamationmark")
                .font(.body)
                .foregroundColor(.black.opacity(0.7))
        }
    }

    private func stopBounce() {
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) {
            bounceOffset = 0
        }
    }

    private func restartBounce() {
        stopBounce()
        guard bounceAmount > 0 else { return }
        withAnimation(.easeInOut(duration: 0.5).repeatForever(autoreverses: true)) {
            bounceOffset = -bounceAmount
        }
    }
}

struct ClusterPin: View {
    let count: Int
    let oldestTimedPost: TimeInterval?

    private static let ttlHours: Double = AppConstants.postTTLHours

    @State private var sheenPhase: CGFloat = -1.4

    private func ageHours(at date: Date) -> Double {
        guard let oldestTimedPost else { return 0 }
        return Double(date.timeIntervalSince1970 - oldestTimedPost / 1000) / AppConstants.secondsPerHour
    }

    private func ringColor(at date: Date) -> Color {
        let hours = ageHours(at: date)
        if hours > 20 { return .red }
        if hours > 12 { return .yellow }
        return .white
    }

    private func progress(at date: Date) -> Double {
        guard let oldestTimedPost else { return 0 }
        let elapsed = date.timeIntervalSince1970 - oldestTimedPost / 1000
        return min(max(elapsed / (Self.ttlHours * AppConstants.secondsPerHour), 0), 1)
    }

    @ViewBuilder
    private var ring: some View {
        if oldestTimedPost == nil {
            Circle().fill(Color.black.opacity(0.25))
        } else {
            TimelineView(.periodic(from: .now, by: 30)) { context in
                timedRing(at: context.date)
            }
        }
    }

    private func timedRing(at date: Date) -> some View {
        let progress = progress(at: date)
        let color = ringColor(at: date)
        return ZStack {
            Circle().fill(Color.black.opacity(0.25))
            Circle().stroke(color.opacity(0.25), lineWidth: 3)
            Circle()
                .trim(from: progress, to: 1)
                .stroke(color, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                .rotationEffect(.degrees(-90))
        }
    }

    var body: some View {
        ZStack {
            ring
                .frame(width: 52, height: 52)

            Circle()
                .fill(Color.accentColor)
                .frame(width: 44, height: 44)

            Text("\(count)")
                .font(.system(size: 17, weight: .bold))
                .foregroundColor(.white)
        }
        .overlay { sheen }
    }

    private var sheen: some View {
        GeometryReader { geo in
            LinearGradient(
                colors: [.clear, Color(hex: 0x9ecbff).opacity(0.45), .clear],
                startPoint: .leading,
                endPoint: .trailing
            )
            .frame(width: geo.size.width * 0.7)
            .offset(x: sheenPhase * geo.size.width)
        }
        .clipShape(Circle())
        .allowsHitTesting(false)
        .onAppear { startSheen() }
        .onDisappear { resetSheen() }
    }

    private func startSheen() {
        resetSheen()
        withAnimation(.linear(duration: 2.6).repeatForever(autoreverses: false)) {
            sheenPhase = 1.4
        }
    }

    private func resetSheen() {
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) {
            sheenPhase = -1.4
        }
    }
}
