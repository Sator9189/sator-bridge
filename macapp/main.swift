// A window for the dashboard of sator-bridge. It only shows local files and has no network access of its own.
import AppKit
import WebKit

let info = Bundle.main.infoDictionary ?? [:]
let home = URL(fileURLWithPath: info["BridgeHome"] as? String ?? NSHomeDirectory() + "/.sator-bridge", isDirectory: true)
let language = info["BridgeLanguage"] as? String ?? "en"
let russian = language == "ru"
let appName = info["CFBundleName"] as? String ?? "Sator Bridge"

func argument(after flag: String) -> String? {
    guard let i = CommandLine.arguments.firstIndex(of: flag), i + 1 < CommandLine.arguments.count else { return nil }
    return CommandLine.arguments[i + 1]
}

/// Three agents joined by lines, drawn in code so that the repository needs no image files.
func drawIcon(size: Int) -> Data? {
    guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4,
                                     hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return nil }
    let s = CGFloat(size)
    func color(_ hex: Int) -> NSColor {
        NSColor(srgbRed: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1)
    }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    color(0x12272F).setFill()
    NSBezierPath(roundedRect: NSRect(x: s * 0.1, y: s * 0.1, width: s * 0.8, height: s * 0.8), xRadius: s * 0.18, yRadius: s * 0.18).fill()
    let spots: [(CGFloat, CGFloat, Int)] = [(0.29, 0.36, 0xE8763F), (0.71, 0.36, 0x2FA783), (0.5, 0.69, 0x8284F0)]
    let lines = NSBezierPath()
    lines.move(to: NSPoint(x: s * spots[0].0, y: s * spots[0].1))
    for spot in [spots[1], spots[2], spots[0]] { lines.line(to: NSPoint(x: s * spot.0, y: s * spot.1)) }
    lines.lineWidth = s * 0.025
    color(0x9DB4BD).setStroke()
    lines.stroke()
    for (x, y, hex) in spots {
        color(hex).setFill()
        NSBezierPath(ovalIn: NSRect(x: s * (x - 0.095), y: s * (y - 0.095), width: s * 0.19, height: s * 0.19)).fill()
    }
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])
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

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var web: WKWebView!

    func applicationDidFinishLaunching(_ notification: Notification) {
        let settings = WKWebViewConfiguration()
        settings.userContentController.add(self, name: "badge")
        web = WKWebView(frame: .zero, configuration: settings)
        web.navigationDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1240, height: 860), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = appName
        window.minSize = NSSize(width: 560, height: 480)
        window.isReleasedWhenClosed = false
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("dashboard")
        load()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        if let file = argument(after: "--snapshot") {
            window.level = .floating // a covered page updates less often
            DispatchQueue.main.asyncAfter(deadline: .now() + 4) { self.snapshot(to: file) }
        }
    }

    func load() {
        var page = URLComponents(url: home.appendingPathComponent("dashboard.html"), resolvingAgainstBaseURL: false)!
        page.queryItems = [URLQueryItem(name: "lang", value: language)]
        web.loadFileURL(page.url!, allowingReadAccessTo: home)
    }

    /// For checks: saves what the window shows and quits.
    func snapshot(to file: String) {
        web.takeSnapshot(with: nil) { image, _ in
            if let tiff = image?.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) {
                try? png.write(to: URL(fileURLWithPath: file))
            }
            NSApp.terminate(nil)
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let count = message.body as? Int ?? 0
        NSApp.dockTile.badgeLabel = count > 0 ? String(count) : nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.isFileURL == true ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let alert = NSAlert()
        alert.messageText = russian ? "Панель не найдена" : "The dashboard was not found"
        alert.informativeText = (russian ? "Запусти команду «sator-bridge setup». Папка: " : "Run \"sator-bridge setup\". Folder: ") + home.path
        alert.runModal()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { load() }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        window.makeKeyAndOrderFront(nil)
        return true
    }

    @objc func reload(_ sender: Any?) { load() }
}

func makeMenu() -> NSMenu {
    let menu = NSMenu()
    func add(_ title: String, _ items: [(String, Selector, String)]) {
        let holder = NSMenuItem()
        let sub = NSMenu(title: title)
        for (name, action, key) in items { sub.addItem(withTitle: name, action: action, keyEquivalent: key) }
        holder.submenu = sub
        menu.addItem(holder)
    }
    add(appName, [
        (russian ? "Скрыть" : "Hide", #selector(NSApplication.hide(_:)), "h"),
        (russian ? "Завершить" : "Quit", #selector(NSApplication.terminate(_:)), "q"),
    ])
    add(russian ? "Правка" : "Edit", [
        (russian ? "Вырезать" : "Cut", #selector(NSText.cut(_:)), "x"),
        (russian ? "Скопировать" : "Copy", #selector(NSText.copy(_:)), "c"),
        (russian ? "Вставить" : "Paste", #selector(NSText.paste(_:)), "v"),
        (russian ? "Выбрать всё" : "Select All", #selector(NSText.selectAll(_:)), "a"),
    ])
    add(russian ? "Окно" : "Window", [
        (russian ? "Обновить" : "Reload", #selector(AppDelegate.reload(_:)), "r"),
        (russian ? "Свернуть" : "Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
        (russian ? "Закрыть" : "Close", #selector(NSWindow.performClose(_:)), "w"),
    ])
    return menu
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.mainMenu = makeMenu()
app.run()
