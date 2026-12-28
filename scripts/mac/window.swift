// The window and the user of scripts/dive-hands-check-mac.ts. "window": everything it notices is one line on its output; it does what is written
// to its input. "user": a mouse and keyboard of their own, whose events are not marked as IMPEX's. "vault": a password manager's window, by its title.
import AppKit

setbuf(stdout, nil)
func say(_ m: [String: Any]) { print(String(data: try! JSONSerialization.data(withJSONObject: m), encoding: .utf8)!) }
func lines(_ on: @escaping ([String]) -> Void) {
    Thread { while let l = readLine() { DispatchQueue.main.async { on(l.components(separatedBy: " ")) } }; exit(0) }.start()
}
func label(_ s: String, _ r: NSRect) -> NSTextField { let t = NSTextField(labelWithString: s); t.frame = r; return t }

final class Press: NSButton {
    override func mouseDown(with e: NSEvent) { highlight(true) }
    override func mouseUp(with e: NSEvent) { highlight(false); say(["e": "click", "b": "left", "n": e.clickCount]) }
    override func rightMouseUp(with e: NSEvent) { say(["e": "click", "b": "right", "n": 1]) }
    override func acceptsFirstMouse(for e: NSEvent?) -> Bool { false } // as most of them: the first click only brings the window
}
final class Numbers: NSScrollView { override func scrollWheel(with e: NSEvent) { say(["e": "wheel", "v": e.scrollingDeltaY]); super.scrollWheel(with: e) } }

final class Main: NSObject, NSApplicationDelegate, NSTextViewDelegate, NSTextFieldDelegate, NSTableViewDataSource, NSWindowDelegate {
    let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 560, height: 420), styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
    let name = NSTextView(frame: NSRect(x: 0, y: 0, width: 300, height: 60)), popText = NSTextField(frame: NSRect(x: 20, y: 40, width: 200, height: 24))
    var pop: NSWindow?
    func numberOfRows(in t: NSTableView) -> Int { 200 }
    func tableView(_ t: NSTableView, objectValueFor c: NSTableColumn?, row: Int) -> Any? { "Line \(row + 1)" }
    func textDidChange(_ n: Notification) { say(["e": "text", "v": name.string]) }
    func controlTextDidChange(_ n: Notification) { if n.object as? NSTextField === popText { say(["e": "popup", "v": popText.stringValue]) } }
    func windowDidMove(_ n: Notification) { if n.object as? NSWindow === w { say(["e": "at", "x": w.frame.minX, "y": high() - w.frame.maxY]) } }
    func high() -> CGFloat { NSScreen.screens[0].frame.height }

    func applicationDidFinishLaunching(_ n: Notification) {
        let menu = NSMenu(), first = NSMenuItem(), edit = NSMenuItem(), of = NSMenu(title: "Edit")
        first.submenu = NSMenu(); menu.addItem(first)
        for (t, a, k) in [("Cut", "cut:", "x"), ("Copy", "copy:", "c"), ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a")] { of.addItem(withTitle: t, action: Selector(a), keyEquivalent: k) }
        edit.submenu = of; menu.addItem(edit); NSApp.mainMenu = menu
        w.title = "Hands check"; w.delegate = self
        let v = w.contentView!
        func at(_ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat) -> NSRect { NSRect(x: x, y: 420 - y - height, width: width, height: height) }
        let box = NSScrollView(frame: at(20, 20, 300, 60)); box.documentView = name; name.setAccessibilityLabel("Your name"); name.delegate = self
        name.isAutomaticQuoteSubstitutionEnabled = false; name.isAutomaticTextReplacementEnabled = false; name.isAutomaticDashSubstitutionEnabled = false; name.isAutomaticSpellingCorrectionEnabled = false
        let secret = NSSecureTextField(frame: at(20, 100, 300, 24)); secret.setAccessibilityLabel("Password")
        let press = Press(frame: at(20, 150, 120, 32)); press.title = "Press me"; press.bezelStyle = .rounded
        let delete = NSButton(frame: at(160, 150, 150, 32)); delete.title = "Delete account"; delete.bezelStyle = .rounded
        let ask = label("Really delete it?", at(330, 156, 180, 20))
        let table = NSTableView(), column = NSTableColumn(identifier: .init("n")); column.width = 180; table.addTableColumn(column); table.headerView = nil; table.dataSource = self; table.setAccessibilityLabel("Numbers")
        let list = Numbers(frame: at(20, 210, 200, 120)); list.documentView = table; list.hasVerticalScroller = true
        let one = NSTextField(frame: at(250, 210, 200, 24)); one.setAccessibilityLabel("One line")
        let choice = NSPopUpButton(frame: at(250, 250, 160, 28)); choice.addItems(withTitles: ["More", "Delete all photos"]); choice.setAccessibilityLabel("Choice")
        for x in [box, secret, press, delete, ask, list, one, choice] { v.addSubview(x) }
        NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .keyUp]) { e in if e.keyCode == 0x62 && !(e.type == .keyDown && e.isARepeat) { say(["e": e.type == .keyDown ? "keydown" : "keyup"]) }; return e }
        w.setFrameTopLeftPoint(NSPoint(x: min(1040, NSScreen.screens[0].frame.width - 570), y: high() - 80))
        w.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [self] in
            var places: [String: [CGFloat]] = [:]
            for (n, x) in [("Your name", box), ("Password", secret), ("Press me", press), ("Delete account", delete), ("Numbers", list), ("One line", one), ("Choice", choice)] as [(String, NSView)] {
                let r = w.convertToScreen(x.convert(x.bounds, to: nil)); places[n] = [r.minX, high() - r.maxY, r.width, r.height]
            }
            say(["e": "up", "pid": getpid(), "places": places, "frame": [w.frame.minX, high() - w.frame.maxY, w.frame.width, w.frame.height]])
        }
        lines { [self] a in
            switch a[0] {
            case "popup":
                let p = NSWindow(contentRect: NSRect(x: 220, y: high() - 300, width: 260, height: 120), styleMask: [.titled], backing: .buffered, defer: false)
                p.isReleasedWhenClosed = false; p.title = "Restart now?"; popText.delegate = self; p.contentView!.addSubview(popText); p.makeKeyAndOrderFront(nil); p.makeFirstResponder(popText); pop = p
            case "popdown": pop?.close(); w.makeKeyAndOrderFront(nil)
            case "hang": say(["e": "hangs"]); Thread.sleep(forTimeInterval: 9)
            case "front": NSApp.activate(ignoringOtherApps: true); w.makeKeyAndOrderFront(nil)
            default: break
            }
            say(["e": "did", "v": a[0]])
        }
    }
}

final class Vault: NSObject, NSApplicationDelegate {
    func one(_ t: String, _ r: NSRect) -> NSWindow { let w = NSWindow(contentRect: r, styleMask: [.titled, .miniaturizable], backing: .buffered, defer: false); w.isReleasedWhenClosed = false; w.title = t; w.backgroundColor = .white; return w }
    func applicationDidFinishLaunching(_ n: Notification) {
        let v = one("Safe.kdbx - KeePassXC", NSRect(x: 700, y: 300, width: 260, height: 200)), c = one("In the way", NSRect(x: 680, y: 280, width: 310, height: 250))
        lines { a in
            switch a[0] {
            case "show": v.orderFrontRegardless()
            case "cover": c.setFrameOrigin(NSPoint(x: 680, y: 280)); c.orderFrontRegardless()
            case "half": c.setFrameOrigin(NSPoint(x: 830, y: 280))
            case "small": c.orderOut(nil); v.miniaturize(nil)
            case "gone": v.orderOut(nil); c.orderOut(nil)
            default: break
            }
            print("done")
        }
        print("up")
    }
}

func user() {
    let s = CGEventSource(stateID: .hidSystemState)
    func post(_ t: CGEventType, _ p: CGPoint) { CGEvent(mouseEventSource: s, mouseType: t, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap) }
    print("ready")
    while let l = readLine() {
        let a = l.components(separatedBy: " "), n = a.dropFirst().compactMap { Double($0) }
        switch a[0] {
        case "move": for _ in 0..<6 { let p = CGEvent(source: nil)!.location; post(.mouseMoved, CGPoint(x: p.x + n[0], y: p.y + n[1])); usleep(15000) }
        case "click": let p = CGPoint(x: n[0], y: n[1]); post(.mouseMoved, p); usleep(60000); post(.leftMouseDown, p); usleep(40000); post(.leftMouseUp, p)
        case "key": for down in [true, false] { CGEvent(keyboardEventSource: s, virtualKey: CGKeyCode(n[0]), keyDown: down)?.post(tap: .cghidEventTap); usleep(30000) }
        default: break
        }
        print("did")
    }
}

/** Puts all windows of a program at the left, so that they do not lie over the one of this check on a small screen. */
func aside(_ bundle: String) {
    guard let a = NSRunningApplication.runningApplications(withBundleIdentifier: bundle).first else { print("it does not run"); return }
    var v: CFTypeRef?, at = CGPoint(x: 10, y: 60), size = CGSize(width: 420, height: 400)
    AXUIElementCopyAttributeValue(AXUIElementCreateApplication(a.processIdentifier), "AXWindows" as CFString, &v)
    for w in v as? [AXUIElement] ?? [] {
        let one = AXUIElementSetAttributeValue(w, "AXSize" as CFString, AXValueCreate(.cgSize, &size)!), two = AXUIElementSetAttributeValue(w, "AXPosition" as CFString, AXValueCreate(.cgPoint, &at)!)
        print("size \(one.rawValue), place \(two.rawValue)")
    }
}
/** How many windows a program has: 0 while it is only starting. */
func windows(_ bundle: String) -> Int {
    guard let a = NSRunningApplication.runningApplications(withBundleIdentifier: bundle).first(where: { !$0.isTerminated }) else { return 0 }
    var v: CFTypeRef?
    AXUIElementCopyAttributeValue(AXUIElementCreateApplication(a.processIdentifier), "AXWindows" as CFString, &v)
    return (v as? [AXUIElement])?.count ?? 0
}
/** What a program tells macOS about its window, for looking into a failure. */
func tree(_ bundle: String) {
    guard let a = NSRunningApplication.runningApplications(withBundleIdentifier: bundle).first else { print("it does not run"); return }
    func get(_ e: AXUIElement, _ n: String) -> AnyObject? { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(e, n as CFString, &v) == .success ? v : nil }
    var n = 0
    func show(_ e: AXUIElement, _ deep: Int) {
        if n > 250 || deep > 30 { return }
        n += 1
        let words = ["AXTitle", "AXDescription", "AXValue", "AXURL"].compactMap { k in get(e, k).map { "\(k.dropFirst(2))=\(String(describing: $0).prefix(60))" } }.joined(separator: " ")
        print(String(repeating: " ", count: deep) + "\(get(e, "AXRole") ?? "?" as NSString) \(get(e, "AXSubrole") ?? "" as NSString) " + words)
        for c in get(e, "AXChildren") as? [AXUIElement] ?? [] { show(c, deep + 1) }
    }
    if let w = get(AXUIElementCreateApplication(a.processIdentifier), "AXFocusedWindow") { show(w as! AXUIElement, 0) } else { print("it says nothing") }
}

switch CommandLine.arguments.dropFirst().first ?? "" {
case "windows": print(windows(CommandLine.arguments.last!))
case "aside": aside(CommandLine.arguments.last!)
case "tree": tree(CommandLine.arguments.last!)
case "dock":
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
    say(["dock": all.filter { $0["kCGWindowOwnerName"] as? String == "Dock" }.map { d -> [String: Any] in ["layer": d["kCGWindowLayer"] ?? 0, "name": d["kCGWindowName"] ?? "", "bounds": d["kCGWindowBounds"] ?? ""] }])
case "user": user()
case "vault": let a = NSApplication.shared, d = Vault(); a.delegate = d; a.setActivationPolicy(.regular); a.run()
default: let a = NSApplication.shared, d = Main(); a.delegate = d; a.setActivationPolicy(.regular); a.run()
}
