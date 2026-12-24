// SATOR BRIDGE for the Mac: an icon in the menu bar, a card under it, a window and an optional tab at the edge of the screen.
// It only shows local files and has no network access of its own.
import AppKit
import ServiceManagement
import UserNotifications
import WebKit

let info = Bundle.main.infoDictionary ?? [:]
let home = URL(fileURLWithPath: info["BridgeHome"] as? String ?? NSHomeDirectory() + "/.sator-bridge", isDirectory: true)
let appName = "SATOR BRIDGE"
let agents = ["claude", "antigravity", "codex"] // the order on the arch, left to right
let names = ["claude": "Claude", "antigravity": "Antigravity", "codex": "Codex"]

func argument(after flag: String) -> String? {
    guard let i = CommandLine.arguments.firstIndex(of: flag), i + 1 < CommandLine.arguments.count else { return nil }
    return CommandLine.arguments[i + 1]
}

func color(_ hex: Int) -> NSColor {
    NSColor(srgbRed: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1)
}
let colors = ["claude": color(0xF2703F), "antigravity": color(0x8478FF), "codex": color(0x1FA884)]

let ground = NSColor(name: nil) { $0.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? color(0x15162A) : color(0xF7F7FB) }

// MARK: the sign, an arch with three agents, drawn in code so that the repository needs no image files

func arch(from a: NSPoint, top: NSPoint, to b: NSPoint, lean: CGFloat) -> NSBezierPath {
    // Two quadratic curves as in the page, written as cubic ones.
    let path = NSBezierPath()
    func add(_ p: NSPoint, _ q: NSPoint, _ r: NSPoint) {
        path.curve(to: r, controlPoint1: NSPoint(x: p.x + (q.x - p.x) * 2 / 3, y: p.y + (q.y - p.y) * 2 / 3), controlPoint2: NSPoint(x: r.x + (q.x - r.x) * 2 / 3, y: r.y + (q.y - r.y) * 2 / 3))
    }
    path.move(to: a)
    add(a, NSPoint(x: a.x + lean, y: top.y), top)
    add(top, NSPoint(x: b.x - lean, y: top.y), b)
    path.lineCapStyle = .round
    return path
}

func drawIcon(size: Int) -> Data? {
    guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4,
                                     hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return nil }
    let s = CGFloat(size)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let plate = NSBezierPath(roundedRect: NSRect(x: s * 0.1, y: s * 0.1, width: s * 0.8, height: s * 0.8), xRadius: s * 0.18, yRadius: s * 0.18)
    NSGradient(starting: color(0x2B2C55), ending: color(0x12132A))?.draw(in: plate, angle: -90)
    let spots = [NSPoint(x: s * 0.27, y: s * 0.36), NSPoint(x: s * 0.5, y: s * 0.67), NSPoint(x: s * 0.73, y: s * 0.36)]
    let line = arch(from: spots[0], top: spots[1], to: spots[2], lean: s * 0.02)
    line.lineWidth = s * 0.035
    color(0xC9CAE6).setStroke()
    line.stroke()
    for (agent, spot) in zip(agents, spots) {
        let ball = NSBezierPath(ovalIn: NSRect(x: spot.x - s * 0.088, y: spot.y - s * 0.088, width: s * 0.176, height: s * 0.176))
        let base = colors[agent]!
        NSGradient(starting: base.blended(withFraction: 0.35, of: .white)!, ending: base)?.draw(in: ball, angle: -60)
    }
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])
}

/// The menu bar icon: working agents are lit, a red mark means a failed task nobody has looked at.
func statusImage(busy: Set<String>, alert: Bool) -> NSImage {
    let image = NSImage(size: NSSize(width: 22, height: 18), flipped: false) { _ in
        let spots = [NSPoint(x: 4, y: 4.5), NSPoint(x: 11, y: 13), NSPoint(x: 18, y: 4.5)]
        let line = arch(from: spots[0], top: spots[1], to: spots[2], lean: 0.8)
        line.lineWidth = 1.5
        NSColor.labelColor.withAlphaComponent(0.55).setStroke()
        line.stroke()
        for (agent, spot) in zip(agents, spots) {
            let r: CGFloat = busy.contains(agent) ? 3.7 : 2.9
            (busy.contains(agent) ? colors[agent]! : NSColor.labelColor).setFill()
            NSBezierPath(ovalIn: NSRect(x: spot.x - r, y: spot.y - r, width: r * 2, height: r * 2)).fill()
        }
        if alert {
            NSColor.systemRed.setFill()
            NSBezierPath(ovalIn: NSRect(x: 16, y: 12, width: 6, height: 6)).fill()
        }
        return true
    }
    image.isTemplate = busy.isEmpty && !alert
    return image
}

if let folder = argument(after: "--make-icon") {
    for size in [16, 32, 128, 256, 512] {
        for scale in [1, 2] {
            let name = "icon_\(size)x\(size)\(scale == 2 ? "@2x" : "").png"
            try? drawIcon(size: size * scale)?.write(to: URL(fileURLWithPath: folder).appendingPathComponent(name))
        }
    }
    exit(0)
}

// MARK: data

struct Task {
    let id: String, target: String, status: String, title: String, finished: String, milliseconds: Double
    init?(_ raw: [String: Any]) {
        guard let id = raw["job_id"] as? String, let target = raw["target"] as? String, let status = raw["status"] as? String else { return nil }
        self.id = id
        self.target = target
        self.status = status
        title = (raw["prompt_preview"] as? String ?? "").split(whereSeparator: \.isWhitespace).joined(separator: " ")
        finished = raw["finished_at"] as? String ?? ""
        milliseconds = raw["duration_ms"] as? Double ?? 0
    }
    var failed: Bool { ["failed", "timed_out", "lost"].contains(status) }
}

/// state.js is a script for the page: window.… = JSON.parse("…");
func readState() -> (active: [Task], recent: [Task])? {
    guard let text = try? String(contentsOf: home.appendingPathComponent("state.js"), encoding: .utf8),
          let start = text.range(of: "JSON.parse("), let end = text.range(of: ")", options: .backwards), start.upperBound < end.lowerBound,
          let inner = try? JSONSerialization.jsonObject(with: Data(text[start.upperBound..<end.lowerBound].utf8), options: .fragmentsAllowed) as? String,
          let state = try? JSONSerialization.jsonObject(with: Data(inner.utf8)) as? [String: Any] else { return nil }
    func list(_ key: String) -> [Task] { (state[key] as? [[String: Any]] ?? []).compactMap(Task.init) }
    return (list("active"), list("recent"))
}

// MARK: views

/// Real system glass on macOS 26, the older blur before it.
func glass(_ content: NSView, radius: CGFloat) -> NSView {
    content.wantsLayer = true
    content.layer?.cornerRadius = radius
    content.layer?.masksToBounds = true
    #if compiler(>=6.2)
    if #available(macOS 26.0, *) {
        let view = NSGlassEffectView()
        view.cornerRadius = radius
        view.tintColor = ground.withAlphaComponent(0.62) // text must stay readable over any wallpaper
        view.contentView = content
        return view
    }
    #endif
    let view = NSVisualEffectView()
    view.material = .popover
    view.state = .active
    view.wantsLayer = true
    view.layer?.cornerRadius = radius
    view.layer?.masksToBounds = true
    content.autoresizingMask = [.width, .height]
    content.frame = view.bounds
    view.addSubview(content)
    return view
}

final class Panel: NSPanel {
    init(size: NSSize) {
        super.init(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        level = .statusBar
        isReleasedWhenClosed = false
        hidesOnDeactivate = false
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
    }
    override var canBecomeKey: Bool { true }
}

/// The page covers the title bar, so this strip gives back dragging and the double click.
final class DragStrip: NSView {
    override var mouseDownCanMoveWindow: Bool { true }
    override func mouseUp(with event: NSEvent) { if event.clickCount == 2 { window?.performZoom(nil) } }
}

/// The tab at the edge: three lights and the number of tasks.
final class EdgeView: NSView {
    var busy: Set<String> = []
    var count = 0
    var alert = false
    var onEnter: () -> Void = {}
    var onDrag: () -> Void = {}
    var onDrop: () -> Void = {}
    private var grip: NSPoint?
    private var moved = false

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeAlways], owner: self))
    }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func mouseEntered(with event: NSEvent) { if grip == nil { onEnter() } }
    override func mouseDown(with event: NSEvent) { grip = event.locationInWindow; moved = false }
    override func mouseDragged(with event: NSEvent) {
        guard let grip, let window else { return }
        if !moved { onDrag() }
        moved = true
        let mouse = NSEvent.mouseLocation
        window.setFrameOrigin(NSPoint(x: mouse.x - grip.x, y: mouse.y - grip.y))
    }
    override func mouseUp(with event: NSEvent) {
        grip = nil
        if moved { onDrop() } else { onEnter() }
    }
    override func draw(_ dirtyRect: NSRect) {
        var y = bounds.height - 18
        for agent in ["claude", "codex", "antigravity"] {
            let r: CGFloat = busy.contains(agent) ? 5 : 4
            colors[agent]!.withAlphaComponent(busy.contains(agent) ? 1 : 0.4).setFill()
            NSBezierPath(ovalIn: NSRect(x: bounds.midX - r, y: y - r, width: r * 2, height: r * 2)).fill()
            y -= 18
        }
        let text = count > 0 ? String(count) : alert ? "!" : ""
        let style: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 12, weight: .semibold), .foregroundColor: count > 0 ? NSColor.labelColor : NSColor.systemRed]
        let size = text.size(withAttributes: style)
        text.draw(at: NSPoint(x: bounds.midX - size.width / 2, y: y - size.height / 2), withAttributes: style)
    }
}

// MARK: the app

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandler, UNUserNotificationCenterDelegate {
    let store = UserDefaults.standard
    let checking = argument(after: "--snapshot") != nil
    var language: String { store.string(forKey: "lang") ?? info["BridgeLanguage"] as? String ?? "en" }
    func say(_ ru: String, _ en: String) -> String { language == "ru" ? ru : en }

    var status: NSStatusItem?
    var window: NSWindow?
    var page: WKWebView?
    var card: Panel!
    var cardPage: WKWebView!
    var edge: Panel?
    var edgeView: EdgeView?
    var outside: [Any] = []
    var hover: Timer?
    var ready: Set<ObjectIdentifier> = []
    var waiting: String? // the task to open as soon as the window page has loaded

    var stamp: Date?
    var known: Set<String>?
    var active: [Task] = []
    var lastFailure = ""
    var denied = false

    func applicationWillFinishLaunching(_ notification: Notification) { UNUserNotificationCenter.current().delegate = self }

    func applicationDidFinishLaunching(_ notification: Notification) {
        store.register(defaults: ["side": false, "notify": true, "sideLeft": false, "sideHeight": 0.6])
        cardPage = makePage("card")
        card = Panel(size: NSSize(width: 360, height: 560))
        card.contentView = glass(cardPage, radius: 26)
        load(cardPage, "card")
        if checking { return check() }

        // A new icon goes to the far left and lands under the camera notch, where nobody sees it. Ask for a place near the clock once;
        // later the user may move it with Command and macOS remembers that.
        let place = "NSStatusItem Preferred Position sator-bridge"
        if store.object(forKey: place) == nil { store.set(200, forKey: place) }
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.autosaveName = "sator-bridge"
        item.button?.target = self
        item.button?.action = #selector(clicked)
        item.button?.sendAction(on: [.leftMouseDown, .rightMouseUp])
        item.button?.imagePosition = .imageLeading
        item.button?.setAccessibilityLabel(appName)
        status = item
        makeMenu()
        refresh()
        let timer = Timer(timeInterval: 2, repeats: true) { [weak self] _ in self?.refresh() }
        timer.tolerance = 0.4
        RunLoop.main.add(timer, forMode: .common)
        showEdge()
        if store.bool(forKey: "notify") { askToNotify() }

        let event = NSAppleEventManager.shared().currentAppleEvent
        let atLogin = event?.eventID == kAEOpenApplication && event?.paramDescriptor(forKeyword: keyAEPropData)?.enumCodeValue == keyAELaunchedAsLogInItem
        if !atLogin { openWindow() }
    }

    // MARK: pages

    func makePage(_ view: String) -> WKWebView {
        let settings = WKWebViewConfiguration()
        settings.userContentController.add(self, name: "app")
        let page = WKWebView(frame: NSRect(x: 0, y: 0, width: 360, height: 560), configuration: settings)
        page.navigationDelegate = self
        if view == "card" { page.setValue(false, forKey: "drawsBackground") }
        return page
    }

    func load(_ page: WKWebView, _ view: String) {
        ready.remove(ObjectIdentifier(page))
        var address = URLComponents(url: home.appendingPathComponent("dashboard.html"), resolvingAgainstBaseURL: false)!
        address.queryItems = [URLQueryItem(name: "lang", value: language), URLQueryItem(name: "view", value: view)]
        page.loadFileURL(address.url!, allowingReadAccessTo: home)
    }

    func call(_ page: WKWebView?, _ function: String, _ value: Any? = nil) {
        guard let page, ready.contains(ObjectIdentifier(page)) else { return }
        let data = value.flatMap { try? JSONSerialization.data(withJSONObject: $0, options: .fragmentsAllowed) }
        page.evaluateJavaScript("window.satorBridge?.\(function)(\(data.map { String(decoding: $0, as: UTF8.self) } ?? "")); null")
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let page = message.webView else { return }
        switch body["do"] as? String {
        case "ready":
            ready.insert(ObjectIdentifier(page))
            sendSettings()
            if page === self.page, let id = waiting {
                waiting = nil
                call(page, "inspect", id)
            }
        case "height":
            guard page === cardPage, let height = body["value"] as? Double, height > 100 else { return }
            var frame = card.frame
            let limit = (card.screen ?? NSScreen.main)?.visibleFrame ?? frame
            let new = min(height, limit.height - 16)
            frame.origin.y = max(limit.minY + 8, frame.maxY - new)
            frame.size.height = new
            card.setFrame(frame, display: true)
            card.invalidateShadow()
        case "open":
            closeCard()
            openWindow(task: body["id"] as? String)
        case "close": closeCard()
        case "stop": if let id = body["id"] as? String { stop(id, page) }
        case "reveal": reveal(folder: body["folder"] as? String ?? "", files: body["files"] as? [String] ?? [])
        case "copy":
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(body["text"] as? String ?? "", forType: .string)
        case "set": change(body["key"] as? String ?? "", to: body["value"])
        default: break
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.isFileURL == true ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard webView === page else { return }
        let alert = NSAlert()
        alert.messageText = say("Файлы приложения не найдены", "The files of the app were not found")
        alert.informativeText = say("Попроси агента запустить «sator-bridge setup». Папка: ", "Run \"sator-bridge setup\". Folder: ") + home.path
        alert.runModal()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { load(webView, webView === cardPage ? "card" : "window") }

    // MARK: actions

    /// The bridge itself stops the task with everything it has started, as the command "cancel" does.
    func stop(_ id: String, _ page: WKWebView) {
        let failed = { [weak self] in DispatchQueue.main.async { self?.call(page, "stopFailed", id) } }
        guard id.range(of: #"^\d{8}-\d{6}-[0-9a-f]{6}$"#, options: .regularExpression) != nil,
              let node = info["BridgeNode"] as? String, let script = info["BridgeScript"] as? String else { return failed() }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: node)
        process.arguments = [script, "cancel", id, "--reason", say("Остановлено в апке", "Stopped in the app")]
        process.environment = ProcessInfo.processInfo.environment.merging(["SATOR_BRIDGE_HOME": home.path]) { $1 }
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        process.terminationHandler = { if $0.terminationStatus != 0 { failed() } }
        do { try process.run() } catch { failed() }
    }

    func reveal(folder: String, files: [String]) {
        let root = URL(fileURLWithPath: folder, isDirectory: true)
        let found = files.prefix(50).map { root.appendingPathComponent($0) }.filter { FileManager.default.fileExists(atPath: $0.path) }
        guard !found.isEmpty || FileManager.default.fileExists(atPath: folder) else { return NSSound.beep() }
        NSWorkspace.shared.activateFileViewerSelecting(found.isEmpty ? [root] : found)
    }

    // MARK: settings

    func change(_ key: String, to value: Any?) {
        let on = value as? Bool ?? false
        switch key {
        case "side":
            store.set(on, forKey: key)
            showEdge()
        case "notify":
            store.set(on, forKey: key)
            if on { askToNotify() }
        case "login":
            if #available(macOS 13.0, *) {
                do { try on ? SMAppService.mainApp.register() : SMAppService.mainApp.unregister() } catch { NSSound.beep() }
            }
        case "lang":
            store.set(value as? String ?? "en", forKey: key)
            makeMenu()
        default: return
        }
        sendSettings()
    }

    func sendSettings() {
        var login = false
        if #available(macOS 13.0, *) { login = SMAppService.mainApp.status == .enabled }
        let values: [String: Any] = ["side": store.bool(forKey: "side"), "notify": store.bool(forKey: "notify"), "login": login, "denied": denied, "lang": language]
        call(cardPage, "settings", values)
        call(page, "settings", values)
    }

    func askToNotify() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, _ in
            DispatchQueue.main.async {
                self.denied = !granted
                self.sendSettings()
            }
        }
    }

    // MARK: following the tasks

    func refresh() {
        let file = home.appendingPathComponent("state.js").path
        let changed = (try? FileManager.default.attributesOfItem(atPath: file))?[.modificationDate] as? Date
        if changed == stamp, status?.button?.image != nil { return }
        stamp = changed
        let state = readState() ?? ([], [])
        active = state.active
        if let known {
            for task in state.recent where !known.contains(task.id) && task.status != "cancelled" { notify(task) }
        }
        known = Set(state.recent.map(\.id))
        lastFailure = state.recent.filter(\.failed).map(\.finished).max() ?? ""
        if store.string(forKey: "seen") == nil || window?.isKeyWindow == true || card.isVisible { store.set(lastFailure, forKey: "seen") }
        drawStatus()
        if window?.isVisible == true { call(page, "poll") }
        if card.isVisible { call(cardPage, "poll") }
    }

    func drawStatus() {
        let busy = Set(active.map(\.target))
        let alert = lastFailure > store.string(forKey: "seen") ?? ""
        status?.button?.image = statusImage(busy: busy, alert: alert)
        status?.button?.title = active.isEmpty ? "" : " \(active.count)"
        status?.button?.toolTip = active.isEmpty ? say("Все агенты свободны", "All agents are free") : say("В работе: \(active.count)", "Running: \(active.count)")
        NSApp.dockTile.badgeLabel = active.isEmpty ? nil : String(active.count)
        if let edgeView {
            (edgeView.busy, edgeView.count, edgeView.alert) = (busy, active.count, alert)
            edgeView.needsDisplay = true
        }
    }

    func markSeen() {
        store.set(lastFailure, forKey: "seen")
        drawStatus()
    }

    func notify(_ task: Task) {
        guard store.bool(forKey: "notify"), !(NSApp.isActive && window?.isKeyWindow == true) else { return }
        let content = UNMutableNotificationContent()
        let name = names[task.target] ?? task.target
        content.title = task.failed ? say("\(name) не справился", "\(name) failed") : say("\(name) закончил", "\(name) is done")
        let seconds = Int((task.milliseconds / 1000).rounded())
        content.body = "\(task.title.prefix(140))\n" + (seconds < 60 ? "\(seconds) \(say("с", "s"))" : "\(seconds / 60) \(say("мин", "min")) \(seconds % 60) \(say("с", "s"))")
        content.sound = task.failed ? .default : nil
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: task.id, content: content, trigger: nil))
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) { done([.banner, .list, .sound]) }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        openWindow(task: response.notification.request.identifier)
        done()
    }

    // MARK: the card

    @objc func clicked() {
        guard let event = NSApp.currentEvent, event.type == .rightMouseUp || event.modifierFlags.contains(.control) else {
            return card.isVisible ? closeCard() : openCard()
        }
        let menu = NSMenu()
        for (title, action) in [(say("Открыть окно", "Open the window"), #selector(openFromMenu)), (say("Настройки", "Settings"), #selector(openSettings)), (say("Завершить", "Quit"), #selector(quit))] {
            menu.addItem(withTitle: title, action: action, keyEquivalent: "").target = self
        }
        if let button = status?.button { menu.popUp(positioning: nil, at: NSPoint(x: 0, y: button.bounds.height + 5), in: button) }
    }

    @objc func openFromMenu() { openWindow() }
    @objc func quit() { NSApp.terminate(nil) }
    @objc func openSettings() {
        openCard()
        call(cardPage, "openSettings")
    }

    func openCard() {
        guard let button = status?.button, let bar = button.window else { return }
        closeCard() // it may be open already, at the edge too
        let spot = bar.convertToScreen(button.convert(button.bounds, to: nil))
        let area = (bar.screen ?? NSScreen.main!).visibleFrame
        let x = min(max(area.minX + 8, spot.midX - card.frame.width / 2), area.maxX - card.frame.width - 8)
        present(NSPoint(x: x, y: min(spot.minY, area.maxY) - 6 - card.frame.height))
        card.makeKey()
        // The global monitor sees clicks in other apps only, the local one those in our own windows.
        let clicks: NSEvent.EventTypeMask = [.leftMouseDown, .rightMouseDown]
        outside = [
            NSEvent.addGlobalMonitorForEvents(matching: clicks) { [weak self] _ in self?.closeCard() },
            NSEvent.addLocalMonitorForEvents(matching: clicks) { [weak self] event in
                // The icon itself opens and closes the card.
                if let self, event.window !== self.card, event.window !== self.status?.button?.window { self.closeCard() }
                return event
            },
        ].compactMap { $0 }
    }

    func present(_ origin: NSPoint) {
        hover?.invalidate()
        call(cardPage, "reset")
        card.setFrameOrigin(origin)
        card.alphaValue = 0
        card.orderFrontRegardless()
        NSAnimationContext.runAnimationGroup { $0.duration = 0.14; card.animator().alphaValue = 1 }
        markSeen()
    }

    func closeCard() {
        hover?.invalidate()
        outside.forEach(NSEvent.removeMonitor)
        outside = []
        card.orderOut(nil)
    }

    // MARK: the tab at the edge

    func showEdge() {
        guard store.bool(forKey: "side") else {
            edge?.orderOut(nil)
            (edge, edgeView) = (nil, nil)
            return
        }
        guard edge == nil else { return }
        let size = NSSize(width: 28, height: 92)
        let view = EdgeView(frame: NSRect(origin: .zero, size: size))
        view.onEnter = { [weak self] in self?.openCardAtEdge() }
        view.onDrag = { [weak self] in self?.closeCard() }
        view.onDrop = { [weak self] in self?.dropEdge() }
        let panel = Panel(size: size)
        panel.contentView = glass(view, radius: 14)
        (edge, edgeView) = (panel, view)
        placeEdge()
        panel.orderFrontRegardless()
        drawStatus()
    }

    func placeEdge(on screen: NSScreen? = nil) {
        guard let edge, let area = (screen ?? NSScreen.main)?.visibleFrame else { return }
        let y = area.minY + (area.height - edge.frame.height) * min(1, max(0, store.double(forKey: "sideHeight")))
        edge.setFrameOrigin(NSPoint(x: store.bool(forKey: "sideLeft") ? area.minX + 6 : area.maxX - edge.frame.width - 6, y: y))
    }

    func dropEdge() {
        guard let edge, let screen = edge.screen ?? NSScreen.main else { return }
        let area = screen.visibleFrame
        store.set(edge.frame.midX < area.midX, forKey: "sideLeft")
        store.set((edge.frame.minY - area.minY) / (area.height - edge.frame.height), forKey: "sideHeight")
        placeEdge(on: screen)
    }

    func openCardAtEdge() {
        guard let edge, !card.isVisible, let area = (edge.screen ?? NSScreen.main)?.visibleFrame else { return }
        let size = card.frame.size
        let x = store.bool(forKey: "sideLeft") ? edge.frame.maxX + 8 : edge.frame.minX - 8 - size.width
        present(NSPoint(x: x, y: min(max(area.minY + 8, edge.frame.midY - size.height / 2), area.maxY - 8 - size.height)))
        var away = 0
        hover = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            guard let self else { return }
            let near = self.card.frame.union(edge.frame).insetBy(dx: -12, dy: -12)
            away = near.contains(NSEvent.mouseLocation) ? 0 : away + 1
            if away > 3 { self.closeCard() }
        }
    }

    func applicationDidChangeScreenParameters(_ notification: Notification) { placeEdge() }

    // MARK: the window

    func openWindow(task: String? = nil) {
        if window == nil { makeWindow() }
        if let task {
            if let page, ready.contains(ObjectIdentifier(page)) { call(page, "inspect", task) } else { waiting = task }
        }
        NSApp.setActivationPolicy(.regular)
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        call(page, "poll")
        markSeen()
    }

    func makeWindow() {
        let page = makePage("window")
        let new = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 820), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        new.title = appName
        new.titleVisibility = .hidden
        new.titlebarAppearsTransparent = true
        new.toolbar = NSToolbar() // an empty one gives the tall title bar, so the buttons stand level with the name
        new.toolbarStyle = .unified
        new.titlebarSeparatorStyle = .none
        new.backgroundColor = ground
        new.minSize = NSSize(width: 640, height: 520)
        new.isReleasedWhenClosed = false
        new.delegate = self
        let root = NSView(frame: NSRect(x: 0, y: 0, width: 1180, height: 820))
        page.frame = root.bounds
        page.autoresizingMask = [.width, .height]
        let strip = DragStrip(frame: NSRect(x: 0, y: 768, width: 780, height: 52))
        strip.autoresizingMask = [.width, .minYMargin]
        root.addSubview(page)
        root.addSubview(strip)
        new.contentView = root
        new.center()
        new.setFrameAutosaveName("bridge")
        (window, self.page) = (new, page)
        load(page, "window")
    }

    /// Without a window the app lives in the menu bar only and leaves the Dock.
    func windowWillClose(_ notification: Notification) { NSApp.setActivationPolicy(.accessory) }
    func windowDidBecomeKey(_ notification: Notification) { markSeen() }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        openWindow()
        return true
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    @objc func reload() {
        load(cardPage, "card")
        if let page { load(page, "window") }
    }

    // MARK: menu and checks

    func makeMenu() {
        let menu = NSMenu()
        func add(_ title: String, _ items: [(String, Selector, String)]) {
            let holder = NSMenuItem()
            let sub = NSMenu(title: title)
            for (name, action, key) in items { sub.addItem(withTitle: name, action: action, keyEquivalent: key) }
            holder.submenu = sub
            menu.addItem(holder)
        }
        add(appName, [(say("Настройки", "Settings"), #selector(openSettings), ","), (say("Скрыть", "Hide"), #selector(NSApplication.hide(_:)), "h"), (say("Завершить", "Quit"), #selector(NSApplication.terminate(_:)), "q")])
        add(say("Правка", "Edit"), [
            (say("Вырезать", "Cut"), #selector(NSText.cut(_:)), "x"), (say("Скопировать", "Copy"), #selector(NSText.copy(_:)), "c"),
            (say("Вставить", "Paste"), #selector(NSText.paste(_:)), "v"), (say("Выбрать всё", "Select All"), #selector(NSText.selectAll(_:)), "a"),
        ])
        add(say("Окно", "Window"), [
            (say("Обновить", "Reload"), #selector(reload), "r"), (say("Свернуть", "Minimize"), #selector(NSWindow.performMiniaturize(_:)), "m"), (say("Закрыть", "Close"), #selector(NSWindow.performClose(_:)), "w"),
        ])
        NSApp.mainMenu = menu
    }

    /// --snapshot <file.png> [--view card]: saves what the page shows and quits. Touches no settings.
    func check() {
        let small = argument(after: "--view") == "card"
        if !small { makeWindow() }
        let shown: NSWindow = small ? card : window!
        shown.level = .floating // macOS stops the page of a covered window
        shown.center()
        shown.orderFrontRegardless()
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) {
            (small ? self.cardPage : self.page!).takeSnapshot(with: nil) { image, _ in
                if let tiff = image?.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) {
                    try? png.write(to: URL(fileURLWithPath: argument(after: "--snapshot")!))
                }
                NSApp.terminate(nil)
            }
        }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(argument(after: "--snapshot") == nil ? .regular : .accessory)
app.run()
