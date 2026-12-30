// The black panel that grows out of the camera notch, and the tab at the edge of the screen. Both are drawn by SwiftUI.
import AppKit
import SwiftUI

// MARK: shared parts

extension Color {
    static func agent(_ name: String) -> Color { Color(nsColor: colors[name] ?? color(0x8E90AA)) }
    static let soft = Color.white.opacity(0.68)
    static let plate = Color.white.opacity(0.1)
}

/// The signs of the agents, the same lines as in the page, in a box of 24 by 24.
struct Glyph: Shape {
    let agent: String
    func path(in rect: CGRect) -> Path {
        let k = min(rect.width, rect.height) / 24
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.midX + (x - 12) * k, y: rect.midY + (y - 12) * k) }
        let lines: [[CGPoint]]
        switch agent {
        case "claude": lines = [[p(12, 4), p(12, 20)], [p(5, 8), p(19, 16)], [p(19, 8), p(5, 16)]]
        case "codex": lines = [[p(5, 7), p(10, 12), p(5, 17)], [p(12.5, 17.5), p(19, 17.5)]]
        default: lines = [[p(12, 16), p(12, 4)], [p(7, 9), p(12, 4), p(17, 9)], [p(6, 20), p(18, 20)]]
        }
        return Path { path in lines.forEach { path.addLines($0) } }
    }
}

/// A sign inside a ring. The ring shows a share, and while the agent works a light runs around it.
struct AgentRing: View {
    let agent: String
    var share: Double = 0
    var busy = false
    var size: CGFloat = 40
    @Environment(\.accessibilityReduceMotion) private var calm

    var body: some View {
        let line = max(2, size * 0.085)
        ZStack {
            Circle().stroke(Color.white.opacity(0.14), lineWidth: line)
            if busy {
                TimelineView(.animation(minimumInterval: 1 / 60, paused: calm)) { time in
                    let turn = time.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.5) / 1.5
                    Circle().trim(from: 0.02, to: 0.72)
                        .stroke(AngularGradient(colors: [.agent(agent).opacity(0), .agent(agent)], center: .center, startAngle: .degrees(0), endAngle: .degrees(260)), style: StrokeStyle(lineWidth: line, lineCap: .round))
                        .rotationEffect(.degrees(turn * 360))
                }
                .transition(.opacity)
            } else {
                Circle().trim(from: 0, to: max(0.001, share))
                    .stroke(Color.agent(agent), style: StrokeStyle(lineWidth: line, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                    .opacity(share > 0 ? 1 : 0)
            }
            Glyph(agent: agent)
                .stroke(busy ? Color.agent(agent) : .white, style: StrokeStyle(lineWidth: max(1.3, size * 0.05), lineCap: .round, lineJoin: .round))
                .frame(width: size * 0.46, height: size * 0.46)
        }
        .padding(line / 2)
        .frame(width: size, height: size)
    }
}

/// Nobody knows how much of a task is left, so the bar does not pretend to: a light runs along it.
struct RunningBar: View {
    let agent: String
    @Environment(\.accessibilityReduceMotion) private var calm
    var body: some View {
        GeometryReader { box in
            TimelineView(.animation(minimumInterval: 1 / 60, paused: calm)) { time in
                let t = calm ? 0.5 : time.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.9) / 1.9
                let eased = t * t * (3 - 2 * t)
                let width = box.size.width * 0.42
                Capsule().fill(LinearGradient(colors: [.agent(agent).opacity(0), .agent(agent), .white.opacity(0.9)], startPoint: .leading, endPoint: .trailing))
                    .frame(width: width)
                    .offset(x: -width + (box.size.width + width) * eased)
            }
        }
        .frame(height: 4)
        .background(Color.white.opacity(0.14))
        .clipShape(Capsule())
    }
}

enum Rim { static let line = LinearGradient(colors: [.white.opacity(0.32), .white.opacity(0.05), .white.opacity(0.14)], startPoint: .top, endPoint: .bottom) }

struct RoundButton: View {
    let symbol: String
    let label: String
    var size: CGFloat = 34
    var fill = Color.plate
    let action: () -> Void
    @State private var over = false
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: size * 0.36, weight: .bold)).foregroundColor(.white)
                .frame(width: size, height: size)
                .background(Circle().fill(fill)).overlay(Circle().stroke(Rim.line, lineWidth: 1))
                .overlay(Circle().fill(Color.white.opacity(over ? 0.12 : 0)))
                .scaleEffect(over ? 1.06 : 1)
        }
        .buttonStyle(.plain)
        .onHover { inside in withAnimation(.spring(response: 0.25, dampingFraction: 0.7)) { over = inside } }
        .help(label)
        .accessibilityLabel(label)
    }
}

// MARK: glass

/// Fine grain, made once: without it large dark glass looks like plain plastic.
let grain: NSImage = {
    let side = 160
    var seed: UInt64 = 0x5A70
    var dots = [UInt8](repeating: 0, count: side * side * 4)
    for i in 0..<side * side {
        seed = seed &* 6364136223846793005 &+ 1442695040888963407
        let light = UInt8(truncatingIfNeeded: seed >> 40), alpha = UInt8(truncatingIfNeeded: seed >> 50) / 2
        for c in 0..<3 { dots[i * 4 + c] = light > 127 ? alpha : 0 }
        dots[i * 4 + 3] = alpha
    }
    let image = CGImage(width: side, height: side, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: side * 4, space: CGColorSpaceCreateDeviceRGB(),
                        bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue), provider: CGDataProvider(data: Data(dots) as CFData)!, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
    return NSImage(cgImage: image, size: NSSize(width: side / 2, height: side / 2))
}()

struct Blur: NSViewRepresentable {
    func makeNSView(context: Context) -> NSVisualEffectView {
        let view = NSVisualEffectView()
        (view.material, view.blendingMode, view.state) = (.hudWindow, .behindWindow, .active)
        view.appearance = NSAppearance(named: .darkAqua)
        return view
    }
    func updateNSView(_ view: NSVisualEffectView, context: Context) {}
}

/// Dark glass in any shape: what lies behind shines through, with grain and a lit rim. solid is plain black, like the notch itself.
struct GlassFill<S: Shape>: View {
    let shape: S
    var solid = false
    var black: CGFloat = 0 // so much at the top stays black and melts into the notch
    var height: CGFloat = 1
    @Environment(\.accessibilityReduceTransparency) private var opaque

    var body: some View {
        let plain = solid || opaque
        let edge = min(1, black / max(1, height))
        ZStack {
            back.opacity(plain ? 0 : 1)
            shape.fill(LinearGradient(stops: [
                .init(color: .black.opacity(black > 0 || plain ? 1 : 0.5), location: 0), .init(color: .black.opacity(black > 0 || plain ? 1 : 0.5), location: edge),
                .init(color: .black.opacity(plain ? 1 : 0.62), location: min(1, edge + 0.3)), .init(color: .black.opacity(plain ? 1 : 0.42), location: 1),
            ], startPoint: .top, endPoint: .bottom))
            ZStack {
                shape.fill(LinearGradient(colors: [.white.opacity(0), .white.opacity(0.09)], startPoint: .center, endPoint: .bottomTrailing))
                Image(nsImage: grain).resizable(resizingMode: .tile).opacity(0.16).clipShape(shape)
                shape.stroke(LinearGradient(colors: [.white.opacity(0.34), .white.opacity(0.1), .white.opacity(0.42)], startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 1)
            }
            // Beside the camera the black stays clean, or the notch would show.
            .mask(LinearGradient(stops: [.init(color: .black.opacity(black > 0 ? 0 : 1), location: 0), .init(color: .black.opacity(black > 0 ? 0 : 1), location: edge), .init(color: .black, location: min(1, edge + 0.25))], startPoint: .top, endPoint: .bottom).padding(-2))
            .opacity(plain ? 0 : 1)
        }
        .allowsHitTesting(false)
    }

    @ViewBuilder private var back: some View {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) { Color.clear.glassEffect(.regular, in: shape) } else { Blur().clipShape(shape) }
        #else
        Blur().clipShape(shape)
        #endif
    }
}

// MARK: what the panel shows

final class BridgeModel: ObservableObject {
    enum Phase { case rest, hover, open }
    @Published var phase = Phase.rest
    @Published var active: [Task] = []
    @Published var recent: [Task] = []
    @Published var today: [String: Double] = [:] // new tokens per agent
    @Published var finished: Task? // shown for a few seconds
    @Published var russian = false
    @Published var asking: String? // the task whose stop button waits for the second click
    @Published var stopping: Set<String> = []
    @Published var left = false // the tab stands at the left edge
    @Published var edgeOver = false
    var notch = CGSize(width: 190, height: 32)
    var hasNotch = true

    var onStop: (String) -> Void = { _ in }
    var onOpen: (String?) -> Void = { _ in }
    var onSettings: () -> Void = {}

    func say(_ ru: String, _ en: String) -> String { russian ? ru : en }
    var total: Double { today.values.reduce(0, +) }
    func share(_ agent: String) -> Double { total > 0 ? (today[agent] ?? 0) / total : 0 }
    var busy: Set<String> { Set(active.map(\.target)) }

    var size: CGSize {
        switch phase {
        case .open: return CGSize(width: 660, height: notch.height + 264)
        case .hover: return CGSize(width: 500, height: notch.height + 88)
        case .rest:
            if finished != nil { return CGSize(width: 400, height: notch.height + 58) }
            return CGSize(width: notch.width + (active.isEmpty ? 0 : 148), height: notch.height)
        }
    }
    /// Without a camera notch there is nothing to hide behind, so an idle panel is not drawn.
    var hidden: Bool { !hasNotch && phase == .rest && active.isEmpty && finished == nil }

    func number(_ n: Double) -> String {
        let (value, unit) = n >= 999_500 ? (n / 1e6, say(" млн", "M")) : n >= 1000 ? (n / 1000, say(" тыс.", "K")) : (n, "")
        let text = String(format: value < 99.95 && !unit.isEmpty ? "%.1f" : "%.0f", value).replacingOccurrences(of: ".0", with: "")
        return (russian ? text.replacingOccurrences(of: ".", with: ",") : text) + unit
    }
    func short(_ n: Double) -> String { number(n).replacingOccurrences(of: " тыс.", with: "к").replacingOccurrences(of: " млн", with: "м") }
    func clock(_ seconds: Double) -> String {
        let s = max(0, Int(seconds.rounded()))
        return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
    }
    func asked(_ task: Task) -> String {
        if let from = names[task.caller] { return say("по просьбе \(from)", "for \(from)") }
        return say("по твоей просьбе", "for you")
    }
    /// The current step in plain words, the same as in the page.
    func doing(_ task: Task) -> String {
        let words = [
            "read": say("читает", "reads"), "search": say("ищет по проекту", "searches the project"), "edit": say("правит", "edits"), "diff": say("смотрит изменения", "looks at the changes"),
            "test": say("гоняет тесты", "runs tests"), "build": say("собирает и проверяет", "builds and checks"), "web": say("смотрит в интернете", "looks on the web"),
            "run": say("выполняет команду", "runs a command"), "wait": say("ждёт, пока закончится команда", "waits for a command"), "tool": say("пользуется инструментом", "uses a tool"),
        ]
        if let word = words[task.act] { return task.on.isEmpty ? word : "\(word) \(task.on)" }
        return task.event.isEmpty ? say("запускается", "starting") : task.event
    }
    func pressStop(_ id: String) {
        guard !stopping.contains(id) else { return }
        if asking == id {
            asking = nil
            stopping.insert(id)
            onStop(id)
            return
        }
        asking = id
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in if self?.asking == id { self?.asking = nil } }
    }
}

// MARK: the panel at the notch

/// Hangs from the top edge: the upper corners flow into the edge, the lower ones are round.
struct NotchShape: Shape {
    var flare: CGFloat
    var radius: CGFloat
    var animatableData: AnimatablePair<CGFloat, CGFloat> {
        get { AnimatablePair(flare, radius) }
        set { (flare, radius) = (newValue.first, newValue.second) }
    }
    func path(in r: CGRect) -> Path {
        let round = min(radius, r.height / 2, r.width / 2)
        var p = Path()
        p.move(to: CGPoint(x: r.minX - flare, y: r.minY))
        p.addQuadCurve(to: CGPoint(x: r.minX, y: r.minY + flare), control: CGPoint(x: r.minX, y: r.minY))
        p.addLine(to: CGPoint(x: r.minX, y: r.maxY - round))
        p.addArc(tangent1End: CGPoint(x: r.minX, y: r.maxY), tangent2End: CGPoint(x: r.minX + round, y: r.maxY), radius: round)
        p.addLine(to: CGPoint(x: r.maxX - round, y: r.maxY))
        p.addArc(tangent1End: CGPoint(x: r.maxX, y: r.maxY), tangent2End: CGPoint(x: r.maxX, y: r.maxY - round), radius: round)
        p.addLine(to: CGPoint(x: r.maxX, y: r.minY + flare))
        p.addQuadCurve(to: CGPoint(x: r.maxX + flare, y: r.minY), control: CGPoint(x: r.maxX, y: r.minY))
        p.closeSubpath()
        return p
    }
}

/// Content comes into focus while the shape is still growing.
struct Focus: ViewModifier {
    let on: Bool
    func body(content: Content) -> some View { content.opacity(on ? 1 : 0).blur(radius: on ? 0 : 9).scaleEffect(on ? 1 : 0.94, anchor: .top) }
}
extension AnyTransition {
    static var focus: AnyTransition {
        .asymmetric(insertion: .modifier(active: Focus(on: false), identity: Focus(on: true)).animation(.easeOut(duration: 0.28).delay(0.07)),
                    removal: .modifier(active: Focus(on: false), identity: Focus(on: true)).animation(.easeIn(duration: 0.11)))
    }
}

struct NotchView: View {
    @ObservedObject var model: BridgeModel

    var body: some View {
        let size = model.size
        let big = model.phase != .rest || model.finished != nil
        let shape = NotchShape(flare: big ? 12 : 6, radius: model.phase == .open ? 32 : big ? 28 : 11)
        ZStack(alignment: .top) {
            GlassFill(shape: shape, solid: !big, black: model.notch.height, height: size.height)
                .background(shape.fill(Color.black.opacity(big ? 0.2 : 0)).blur(radius: 18).offset(y: 10))
            content.frame(width: size.width, height: size.height, alignment: .top).clipShape(shape)
        }
        .frame(width: size.width, height: size.height)
        .contentShape(Rectangle())
        .onTapGesture { if model.phase != .open { model.phase = .open } }
        .opacity(model.hidden ? 0 : 1)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .animation(.spring(response: 0.42, dampingFraction: model.phase == .rest ? 0.95 : 0.78), value: model.phase)
        .animation(.spring(response: 0.45, dampingFraction: 0.82), value: model.finished?.id)
        .animation(.spring(response: 0.45, dampingFraction: 0.85), value: model.active.map(\.id))
        .environment(\.colorScheme, .dark)
    }

    @ViewBuilder var content: some View {
        switch model.phase {
        case .open: OpenView(model: model).transition(.focus)
        case .hover: HoverView(model: model).padding(.top, model.notch.height).transition(.focus)
        case .rest:
            if let task = model.finished {
                FinishedView(model: model, task: task).padding(.top, model.notch.height).transition(.focus)
            } else if let task = model.active.first {
                HStack {
                    AgentRing(agent: task.target, busy: true, size: 22)
                    Spacer()
                    Elapsed(model: model, task: task).font(.system(size: 12, weight: .semibold)).foregroundColor(.agent(task.target))
                }
                .padding(.horizontal, 16)
                .frame(height: model.notch.height)
                .transition(.focus)
            }
        }
    }
}

struct Elapsed: View {
    let model: BridgeModel
    let task: Task
    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { time in
            Text(model.clock(task.started.map { time.date.timeIntervalSince($0) } ?? 0)).monospacedDigit()
        }
    }
}

struct FinishedView: View {
    let model: BridgeModel
    let task: Task
    @State private var drawn = false
    var body: some View {
        HStack(spacing: 13) {
            AgentRing(agent: task.target, share: drawn ? 1 : 0, size: 36)
            VStack(alignment: .leading, spacing: 1) {
                let name = names[task.target] ?? task.target
                Text(task.failed ? model.say("\(name) не справился", "\(name) failed") : model.say("\(name) закончил", "\(name) is done")).font(.system(size: 13.5, weight: .semibold)).foregroundColor(.white)
                Text(task.title).font(.system(size: 12)).foregroundColor(.soft).lineLimit(1)
            }
            Spacer(minLength: 8)
            Text(model.clock(task.milliseconds / 1000)).font(.system(size: 12, weight: .medium)).monospacedDigit().foregroundColor(.soft)
            Image(systemName: task.failed ? "exclamationmark.circle.fill" : "checkmark.circle.fill").font(.system(size: 20)).foregroundColor(task.failed ? .red : .green).scaleEffect(drawn ? 1 : 0.3)
        }
        .padding(.horizontal, 20)
        .frame(height: 50)
        .onAppear { withAnimation(.spring(response: 0.6, dampingFraction: 0.65).delay(0.15)) { drawn = true } }
    }
}

struct StopButton: View {
    @ObservedObject var model: BridgeModel
    let task: Task
    var size: CGFloat = 34
    var body: some View {
        let sure = model.asking == task.id
        Button { model.pressStop(task.id) } label: {
            HStack(spacing: 6) {
                if model.stopping.contains(task.id) { ProgressView().controlSize(.small).scaleEffect(0.7) } else { Image(systemName: "stop.fill").font(.system(size: size * 0.32)) }
                if sure { Text(model.say("Точно?", "Sure?")).font(.system(size: 12, weight: .semibold)).fixedSize() }
            }
            .foregroundColor(.white)
            .padding(.horizontal, sure ? 12 : 0)
            .frame(minWidth: size).frame(height: size)
            .background(Capsule().fill(sure ? Color.red.opacity(0.85) : .plate)).overlay(Capsule().stroke(Rim.line, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .animation(.spring(response: 0.3, dampingFraction: 0.75), value: sure)
        .help(model.say("Остановить", "Stop"))
        .accessibilityLabel(model.say(sure ? "Точно остановить?" : "Остановить", sure ? "Really stop?" : "Stop"))
    }
}

struct HoverView: View {
    @ObservedObject var model: BridgeModel
    var body: some View {
        HStack(spacing: 16) {
            if let task = model.active.first {
                AgentRing(agent: task.target, busy: true, size: 50)
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 5) {
                        Text("\(names[task.target] ?? task.target) \(model.asked(task))").lineLimit(1)
                        Circle().fill(Color.green).frame(width: 6, height: 6)
                        if model.active.count > 1 { Text(model.say("и ещё \(model.active.count - 1)", "and \(model.active.count - 1) more")) }
                    }
                    .font(.system(size: 11.5)).foregroundColor(.soft)
                    Text(task.title).font(.system(size: 14, weight: .semibold)).foregroundColor(.white).lineLimit(1)
                    RunningBar(agent: task.target).padding(.vertical, 1)
                    HStack {
                        Elapsed(model: model, task: task)
                        Spacer()
                        Text(model.doing(task)).lineLimit(1)
                    }
                    .font(.system(size: 11.5)).foregroundColor(.soft)
                }
                StopButton(model: model, task: task, size: 36)
            } else {
                HStack(spacing: 7) {
                    ForEach(["claude", "codex", "antigravity"], id: \.self) { AgentRing(agent: $0, share: model.share($0), size: 38) }
                }
                VStack(alignment: .leading, spacing: 3) {
                    Text(model.say("Все агенты свободны", "All agents are free")).font(.system(size: 14, weight: .semibold)).foregroundColor(.white)
                    Text(model.say("Сегодня \(model.number(model.total)) новых токенов", "\(model.number(model.total)) new tokens today")).font(.system(size: 12)).foregroundColor(.soft)
                }
                Spacer()
                RoundButton(symbol: "macwindow", label: model.say("Открыть окно", "Open the window"), size: 36) { model.onOpen(nil) }
            }
        }
        .padding(.horizontal, 22)
        .frame(height: 80)
    }
}

/// The arch with three agents. Lights fly along it from the one who asked to the one who works.
struct ArchView: View {
    @ObservedObject var model: BridgeModel
    @Environment(\.accessibilityReduceMotion) private var calm

    static func spot(_ agent: String, _ s: CGSize) -> CGPoint {
        switch agent {
        case "claude": return CGPoint(x: 25, y: s.height - 25)
        case "codex": return CGPoint(x: s.width - 25, y: s.height - 25)
        default: return CGPoint(x: s.width / 2, y: 25)
        }
    }
    static func control(_ a: String, _ b: String, _ s: CGSize) -> CGPoint {
        let pair = Set([a, b])
        if pair == ["claude", "codex"] { return CGPoint(x: s.width / 2, y: s.height + 6) }
        return CGPoint(x: pair.contains("claude") ? 34 : s.width - 34, y: 25)
    }

    var body: some View {
        GeometryReader { box in
            let s = box.size
            TimelineView(.animation(minimumInterval: 1 / 60, paused: calm || model.active.isEmpty)) { time in
                Canvas { g, _ in
                    for (a, b) in [("claude", "antigravity"), ("antigravity", "codex"), ("claude", "codex")] {
                        g.stroke(Path { $0.move(to: Self.spot(a, s)); $0.addQuadCurve(to: Self.spot(b, s), control: Self.control(a, b, s)) }, with: .color(.white.opacity(0.13)), lineWidth: 1.5)
                    }
                    for task in model.active where names[task.caller] != nil {
                        let (from, via, to) = (Self.spot(task.caller, s), Self.control(task.caller, task.target, s), Self.spot(task.target, s))
                        g.stroke(Path { $0.move(to: from); $0.addQuadCurve(to: to, control: via) }, with: .linearGradient(Gradient(colors: [.agent(task.caller), .agent(task.target)]), startPoint: from, endPoint: to), lineWidth: 2)
                        for i in 0..<30 {
                            let t = calm ? Double(i) / 30 : (time.date.timeIntervalSinceReferenceDate / 1.7 - Double(i) * 0.009).truncatingRemainder(dividingBy: 1)
                            let u = 1 - t
                            let p = CGPoint(x: u * u * from.x + 2 * u * t * via.x + t * t * to.x, y: u * u * from.y + 2 * u * t * via.y + t * t * to.y)
                            let r = 2.8 * (1 - Double(i) / 32)
                            g.fill(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2)), with: .color(.white.opacity(0.8 * pow(1 - Double(i) / 30, 2))))
                        }
                    }
                }
            }
            ForEach(agents, id: \.self) { agent in
                AgentRing(agent: agent, share: model.share(agent), busy: model.busy.contains(agent), size: 42)
                    .background(Circle().fill(Color(white: 0.07)))
                    .position(Self.spot(agent, s))
                    .accessibilityElement()
                    .accessibilityLabel("\(names[agent]!): \(model.number(model.today[agent] ?? 0))")
            }
        }
    }
}

struct OpenView: View {
    @ObservedObject var model: BridgeModel
    var body: some View {
        VStack(spacing: 8) {
            HStack(spacing: 8) {
                Text("SATOR BRIDGE").font(.system(size: 11, weight: .semibold)).tracking(2.4).foregroundColor(.white)
                Spacer()
                RoundButton(symbol: "gearshape.fill", label: model.say("Настройки", "Settings"), size: 26, action: model.onSettings)
                RoundButton(symbol: "macwindow", label: model.say("Открыть окно", "Open the window"), size: 26) { model.onOpen(nil) }
            }
            .padding(.horizontal, 8)
            .frame(height: max(30, model.notch.height))
            HStack(alignment: .top, spacing: 14) {
                VStack(spacing: 0) {
                    ArchView(model: model).frame(height: 132)
                    Spacer(minLength: 0)
                    Text(model.number(model.total)).font(.system(size: 32, weight: .bold)).foregroundColor(.white)
                    Text(model.say("новых токенов сегодня", "new tokens today")).font(.system(size: 12)).foregroundColor(.soft)
                }
                .padding(16)
                .frame(width: 236, height: 238)
                .background(glow)
                .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Rim.line, lineWidth: 1))
                VStack(alignment: .leading, spacing: 2) {
                    HStack {
                        Text(model.active.isEmpty ? model.say("Последние задачи", "Recent tasks") : model.say("В работе: \(model.active.count)", "Running: \(model.active.count)")).foregroundColor(.white)
                        Spacer()
                    }
                    .font(.system(size: 12.5, weight: .semibold))
                    .padding(.horizontal, 10).frame(height: 24)
                    let rows = Array((model.active + model.recent).prefix(5))
                    ForEach(rows, id: \.id) { TaskRow(model: model, task: $0) }
                    if rows.isEmpty {
                        Text(model.say("Попроси одного агента передать задачу другому, и она появится здесь.", "Ask one agent to pass a task to another, and it shows up here.")).font(.system(size: 13)).foregroundColor(.soft).padding(10)
                    }
                    Spacer(minLength: 0)
                }
                .frame(height: 238)
            }
        }
        .padding(.horizontal, 16)
    }
    var glow: some View {
        ZStack {
            Color.white.opacity(0.07)
            if let task = model.active.first {
                RadialGradient(colors: [Color.agent(task.target).opacity(0.42), .clear], center: task.target == "claude" ? .leading : task.target == "codex" ? .trailing : .top, startRadius: 0, endRadius: 190)
            }
        }
    }
}

struct TaskRow: View {
    @ObservedObject var model: BridgeModel
    let task: Task
    @State private var over = false
    var body: some View {
        HStack(spacing: 11) {
            Button { model.onOpen(task.id) } label: {
                HStack(spacing: 11) {
                    AgentRing(agent: task.target, share: task.finished.isEmpty ? 0 : 1, busy: task.finished.isEmpty, size: 26)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(task.title).font(.system(size: 13, weight: .medium)).foregroundColor(.white).lineLimit(1)
                        Text("\(names[task.target] ?? task.target) \(model.asked(task))").font(.system(size: 11)).foregroundColor(.soft).lineLimit(1)
                    }
                    Spacer(minLength: 6)
                    Group {
                        if task.finished.isEmpty { Elapsed(model: model, task: task) } else if task.failed { Text(model.say("ошибка", "failed")).foregroundColor(.red) } else { Text(task.tokens > 0 ? model.number(task.tokens) : "") }
                    }
                    .font(.system(size: 12)).foregroundColor(.soft)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if task.finished.isEmpty { StopButton(model: model, task: task, size: 26) }
        }
        .padding(.horizontal, 10)
        .frame(height: 41)
        .background(RoundedRectangle(cornerRadius: 13, style: .continuous).fill(Color.white.opacity(over ? 0.09 : 0)))
        .onHover { inside in withAnimation(.easeOut(duration: 0.14)) { over = inside } }
    }
}

/// Buttons must react to the first click although another app is in front.
final class FirstClickView<Content: View>: NSHostingView<Content> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

final class NotchPanel: Panel {
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect } // it belongs over the menu bar
    override var canBecomeKey: Bool { false } // typing stays in the app in front
}

/// Places the panel and decides when it opens. The window is larger than the drawing, so clicks beside the drawing are let through.
final class NotchController {
    let model: BridgeModel
    let panel = NotchPanel(size: NSSize(width: 760, height: 420))
    private var monitors: [Any] = []
    private var follow: Timer?
    private var away = 0
    private var inside = 0

    init(model: BridgeModel) {
        self.model = model
        panel.hasShadow = false
        panel.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 2)
        panel.ignoresMouseEvents = true
        panel.contentView = FirstClickView(rootView: NotchView(model: model))
        place()
        let moves: NSEvent.EventTypeMask = [.mouseMoved]
        monitors = [
            NSEvent.addGlobalMonitorForEvents(matching: moves) { [weak self] _ in self?.look() },
            NSEvent.addLocalMonitorForEvents(matching: moves) { [weak self] event in self?.look(); return event },
            NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in self?.close() },
        ].compactMap { $0 }
        panel.orderFrontRegardless()
    }

    func remove() {
        monitors.forEach(NSEvent.removeMonitor)
        follow?.invalidate()
        panel.orderOut(nil)
    }

    func close() { if model.phase != .rest { model.phase = .rest } }

    func place() {
        guard let screen = NSScreen.screens.first(where: { $0.safeAreaInsets.top > 0 }) ?? NSScreen.screens.first else { return }
        let sides = (screen.auxiliaryTopLeftArea?.width ?? 0) + (screen.auxiliaryTopRightArea?.width ?? 0)
        model.hasNotch = screen.safeAreaInsets.top > 0 && sides > 0
        model.notch = model.hasNotch ? CGSize(width: screen.frame.width - sides, height: screen.safeAreaInsets.top) : CGSize(width: 180, height: max(24, screen.frame.maxY - screen.visibleFrame.maxY))
        model.objectWillChange.send()
        panel.setFrameOrigin(NSPoint(x: screen.frame.midX - panel.frame.width / 2, y: screen.frame.maxY - panel.frame.height))
    }

    private var target: NSRect {
        let size = model.size
        return NSRect(x: panel.frame.midX - size.width / 2, y: panel.frame.maxY - size.height, width: size.width, height: size.height + 2) // the pointer stops exactly at the edge
    }

    private func look() {
        guard follow == nil, target.contains(NSEvent.mouseLocation) else { return }
        (away, inside) = (0, 0)
        let timer = Timer(timeInterval: 0.04, repeats: true) { [weak self] _ in self?.step() }
        RunLoop.main.add(timer, forMode: .common)
        follow = timer
    }

    /// Runs only while the pointer is near. A short wait on the way in keeps the panel shut when the pointer just passes by.
    private func step() {
        let hit = target.insetBy(dx: model.phase == .rest ? 0 : -8, dy: model.phase == .rest ? 0 : -8).contains(NSEvent.mouseLocation)
        panel.ignoresMouseEvents = !hit
        away = hit ? 0 : away + 1
        inside = hit ? inside + 1 : 0
        if model.phase == .rest, inside == 3, NSEvent.pressedMouseButtons == 0 { model.phase = .hover }
        if away > (model.phase == .open ? 12 : 5) {
            model.phase = .rest
            follow?.invalidate()
            follow = nil
        }
    }
}

// MARK: the tab at the edge

/// Grows out of the right edge of the screen: above and below it flows into the edge.
struct EdgeShape: Shape {
    var left: Bool
    func path(in r: CGRect) -> Path {
        let f: CGFloat = 20, c: CGFloat = 22
        var p = Path()
        p.move(to: CGPoint(x: r.maxX, y: r.minY))
        p.addCurve(to: CGPoint(x: r.maxX - f, y: r.minY + f), control1: CGPoint(x: r.maxX, y: r.minY + f * 0.62), control2: CGPoint(x: r.maxX - f * 0.38, y: r.minY + f))
        p.addArc(tangent1End: CGPoint(x: r.minX, y: r.minY + f), tangent2End: CGPoint(x: r.minX, y: r.minY + f + c), radius: c)
        p.addLine(to: CGPoint(x: r.minX, y: r.maxY - f - c))
        p.addArc(tangent1End: CGPoint(x: r.minX, y: r.maxY - f), tangent2End: CGPoint(x: r.minX + c, y: r.maxY - f), radius: c)
        p.addLine(to: CGPoint(x: r.maxX - f, y: r.maxY - f))
        p.addCurve(to: CGPoint(x: r.maxX, y: r.maxY), control1: CGPoint(x: r.maxX - f * 0.38, y: r.maxY - f), control2: CGPoint(x: r.maxX, y: r.maxY - f * 0.62))
        p.closeSubpath()
        return left ? p.applying(CGAffineTransform(a: -1, b: 0, c: 0, d: 1, tx: r.minX + r.maxX, ty: 0)) : p
    }
}

struct EdgeTab: View {
    static let size = CGSize(width: 58, height: 248)
    @ObservedObject var model: BridgeModel
    var body: some View {
        VStack(spacing: 13) {
            ForEach(["claude", "codex", "antigravity"], id: \.self) { agent in
                VStack(spacing: 4) {
                    AgentRing(agent: agent, share: model.share(agent), busy: model.busy.contains(agent), size: 34)
                    Group {
                        if let task = model.active.first(where: { $0.target == agent }) { Elapsed(model: model, task: task).foregroundColor(.agent(agent)) } else { Text(model.short(model.today[agent] ?? 0)).foregroundColor(.white) }
                    }
                    .font(.system(size: 11, weight: .medium)).lineLimit(1)
                }
            }
        }
        .frame(width: Self.size.width, height: Self.size.height)
        .background(GlassFill(shape: EdgeShape(left: model.left)))
        .offset(x: model.edgeOver ? 0 : model.left ? -4 : 4)
        .animation(.spring(response: 0.35, dampingFraction: 0.7), value: model.edgeOver)
        .animation(.spring(response: 0.5, dampingFraction: 0.85), value: model.busy)
        .environment(\.colorScheme, .dark)
    }
}
