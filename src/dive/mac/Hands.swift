// The hands and eyes of IMPEX Dive on a Mac (ADR-0463): the counterpart of windows/Hands.cs, with the same JSON lines (src/dive/hands.ts).
// It moves the mouse, types, reads the controls through macOS' accessibility, notices at once when the user takes over or presses Esc twice,
// and looks whether a window with passwords can be seen. What it finds is said in the words of Windows' own reader (Button, Edit, ListItem ...),
// so that the rules in policy.ts are one set for both.
//
// Built by scripts/build-mac-hands.ts. macOS asks the user once for "Accessibility" and "Screen Recording", in the name of IMPEX.app, which
// starts all of this and never changes itself; until then every request is answered with what is missing.
// Places are points of the whole desktop, from the top left corner of the main screen, as Electron and the accessibility count them.
import AppKit
import ApplicationServices
import Carbon.HIToolbox
import ImageIO
import ScreenCaptureKit

typealias Map = [String: Any]

struct Problem: Error {
    let message: String, code: String
    init(_ message: String, _ code: String = "failed") { self.message = message; self.code = code }
}

@propertyWrapper final class Shared<T> {
    private let lock = NSLock()
    private var value: T
    init(wrappedValue: T) { value = wrappedValue }
    var wrappedValue: T {
        get { lock.lock(); defer { lock.unlock() }; return value }
        set { lock.lock(); value = newValue; lock.unlock() }
    }
}

/** Milliseconds that never jump. */
func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000 }
func rest(_ ms: Double) { usleep(UInt32(max(0, ms) * 1000)) }
func onMain<T>(_ f: () -> T) -> T { Thread.isMainThread ? f() : DispatchQueue.main.sync(execute: f) }
func clean(_ s: String?) -> String { (s ?? "").split(whereSeparator: { $0.isWhitespace || $0 == "\u{fffc}" || $0 == "\u{200e}" }).joined(separator: " ") }
func cut(_ s: String, _ n: Int) -> String { s.count > n ? String(s.prefix(n)) : s }

enum Out {
    private static let queue = DispatchQueue(label: "out")
    static func say(_ m: Map) {
        guard JSONSerialization.isValidJSONObject(m), var line = try? JSONSerialization.data(withJSONObject: m) else { return }
        line.append(10)
        queue.async {
            line.withUnsafeBytes { p in
                var at = 0
                while at < p.count { let n = write(1, p.baseAddress! + at, p.count - at); if n <= 0 { return }; at += n }
            }
        }
    }
}

// ---------- what everybody here knows ----------
enum S {
    @Shared static var armed = false
    @Shared static var stopped = false
    @Shared static var taken = false
    @Shared static var watching = true
    @Shared static var speed = 1 // 0 deliberate, 1 balanced, 2 fast
    @Shared static var person = false // letters come as from somebody's fingers
    @Shared static var slow = false // and those of somebody who types slowly and stops to think
    @Shared static var own = Set<pid_t>()
    @Shared static var lastOutside: pid_t = 0
    @Shared static var lastUser = 0.0
    @Shared static var tapped = false // it notices the user's mouse and keys
    static let eyesOnly = CommandLine.arguments.contains("--eyes")
    static let mine: Int64 = 0x1D1BE
}

/** What macOS lets this do. The user turns it on once, in its settings. */
enum Access {
    static var control: Bool { AXIsProcessTrusted() }
    static var screen: Bool { CGPreflightScreenCaptureAccess() }
    static func need() throws {
        if !control { throw Problem("macOS does not let IMPEX use the mouse and keyboard yet: the user has to turn on IMPEX in System Settings, Privacy & Security, Accessibility. It goes on by itself then.") }
        if !S.tapped { throw Problem("macOS is just letting IMPEX in. Try again in a moment.") }
    }
    /** Asks once, and then says whenever it changes. */
    static func watch() {
        var said: [Bool] = []
        if !S.eyesOnly && !control { _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary) }
        while true {
            let state = [control, screen]
            if !S.eyesOnly && state[0] && !S.tapped { Taps.start() }
            if state != said { said = state; Out.say(["ev": "access", "control": state[0], "screen": state[1]]) }
            rest(state[0] && state[1] ? 5000 : 700)
        }
    }
}

// ---------- programs and windows ----------
enum Apps {
    private static let lock = NSLock()
    private static var known: [pid_t: (app: String, bundle: String)] = [:]
    /** The program's name in small letters and in English: the file name of the app, or for Apple's own the end of its id. */
    static func of(_ pid: pid_t) -> (app: String, bundle: String) {
        if pid == 0 { return ("", "") }
        lock.lock(); defer { lock.unlock() }
        if let k = known[pid] { return k }
        var app = "", bundle = ""
        if let a = NSRunningApplication(processIdentifier: pid) {
            bundle = (a.bundleIdentifier ?? "").lowercased()
            app = a.bundleURL?.deletingPathExtension().lastPathComponent ?? a.executableURL?.lastPathComponent ?? a.localizedName ?? ""
        }
        if app.isEmpty {
            var path = [CChar](repeating: 0, count: 4096)
            if proc_pidpath(pid, &path, 4096) > 0 { app = (String(cString: path) as NSString).lastPathComponent }
        }
        if bundle.hasPrefix("com.apple."), let last = bundle.split(separator: ".").last { app = String(last) }
        let k = (app.lowercased(), bundle)
        if !app.isEmpty { known[pid] = k }
        return k
    }
    static func forget() { lock.lock(); known.removeAll(); lock.unlock() } // a process number is given out again

    private typealias FrontProcess = @convention(c) (UnsafeMutablePointer<UInt64>) -> Int32
    private typealias PidOfProcess = @convention(c) (UnsafePointer<UInt64>, UnsafeMutablePointer<pid_t>) -> Int32
    private static func symbol<T>(_ name: String, _ type: T.Type) -> T? { dlsym(UnsafeMutableRawPointer(bitPattern: -2), name).map { unsafeBitCast($0, to: type) } }
    private static let getFront = symbol("GetFrontProcess", FrontProcess.self), getPid = symbol("GetProcessPID", PidOfProcess.self)
    /** The program in front, asked anew: NSWorkspace learns of a change a little later. */
    static func front() -> pid_t {
        var psn: UInt64 = 0, pid: pid_t = 0
        if let f = getFront, let p = getPid, f(&psn) == 0, p(&psn, &pid) == 0, pid > 0 { return pid }
        return NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
    }
    /** A search box over everything takes the keys while another program stays the one in front. */
    static let panels: Set<String> = ["com.apple.spotlight", "com.runningwithcrayons.alfred", "com.raycast.macos"]
    /** Whose window gets the keys. */
    static func active() -> pid_t {
        for w in Windows.all() where w.layer > 0 && w.frame.width >= 300 && w.frame.height >= 40 && w.alpha > 0 && panels.contains(of(w.pid).bundle) { return w.pid }
        return front()
    }
    static func isOwn(_ pid: pid_t) -> Bool { pid != 0 && S.own.contains(pid) }
    /** The program the user works in: the one in front, or the last one before IMPEX. */
    static func outside() -> pid_t {
        let f = active()
        if f != 0 && !isOwn(f) { S.lastOutside = f; return f }
        let last = S.lastOutside
        if last != 0, let a = NSRunningApplication(processIdentifier: last), !a.isTerminated { return last }
        return Windows.all().first { $0.layer == 0 && !isOwn($0.pid) && $0.frame.width > 80 }?.pid ?? NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder").first?.processIdentifier ?? 0
    }
    static func bring(_ pid: pid_t) -> Bool {
        if pid == 0 { return false }
        if front() == pid { return true }
        let app = AXUIElementCreateApplication(pid)
        for i in 0..<60 {
            if i % 20 == 0 { AXUIElementSetAttributeValue(app, kAXFrontmostAttribute as CFString, kCFBooleanTrue) }
            if i == 10 { NSRunningApplication(processIdentifier: pid)?.activate(options: []) }
            if front() == pid { return true }
            rest(15)
        }
        return false
    }
}

struct Win {
    let id: CGWindowID, pid: pid_t, layer: Int, alpha: Double, frame: CGRect, title: String?
}
enum Windows {
    static func all(_ which: CGWindowListOption = [.optionOnScreenOnly], _ id: CGWindowID = kCGNullWindowID) -> [Win] {
        ((CGWindowListCopyWindowInfo(which, id) as? [[String: Any]]) ?? []).compactMap { d in
            guard let n = d[kCGWindowNumber as String] as? NSNumber, let pid = d[kCGWindowOwnerPID as String] as? NSNumber, let b = d[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b) else { return nil }
            return Win(id: n.uint32Value, pid: pid.int32Value, layer: (d[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0, alpha: (d[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1, frame: r, title: d[kCGWindowName as String] as? String)
        }
    }
    static func one(_ id: CGWindowID) -> Win? { all([.optionIncludingWindow], id).first { $0.id == id } }
    static func screens() -> [CGRect] {
        var n: UInt32 = 0, ids = [CGDirectDisplayID](repeating: 0, count: 16)
        CGGetActiveDisplayList(16, &ids, &n)
        return ids.prefix(Int(n)).map { CGDisplayBounds($0) }
    }
    /** Windows of IMPEX through which one clicks: its glass pane over a whole screen. */
    static func isGlass(_ w: Win) -> Bool { Apps.isOwn(w.pid) && w.layer > 0 && screens().contains { w.frame.contains($0.insetBy(dx: 2, dy: 2)) } }
    /** The window that a click at this place meets. */
    static func at(_ p: CGPoint) -> Win? {
        let high = CGDisplayBounds(CGMainDisplayID()).height
        var below = 0
        for _ in 0..<4 {
            let n = onMain { NSWindow.windowNumber(at: NSPoint(x: p.x, y: high - p.y), belowWindowWithWindowNumber: below) }
            guard n > 0, let w = one(CGWindowID(n)) else { return nil }
            if !isGlass(w) { return w }
            below = n
        }
        return nil
    }
    static func ownAt(_ p: CGPoint) -> Bool { at(p).map { Apps.isOwn($0.pid) } ?? false }
}

// ---------- the user's own mouse and keys ----------
enum Taps {
    private static var port: CFMachPort?
    private static var moveFrom = 0.0, moved = CGPoint.zero, haveMoved = false
    private static var escAt = 0.0
    private static var said = false
    // The user types into IMPEX's own box, and a step brings another program to the front in the middle of a word: the keys that follow are
    // theirs to IMPEX. They are kept from the other program, IMPEX comes back, and then it gets them.
    @Shared static var tookFrom: pid_t = 0
    @Shared static var tookAt = -1.0
    @Shared static var ownKeyAt = -100_000.0
    @Shared static var going = 0
    private static let back = DispatchQueue(label: "back")
    private static let counting = NSLock()
    private static func count(_ by: Int) { counting.lock(); going += by; counting.unlock() }

    static func start() {
        if port != nil { return }
        let kinds: [CGEventType] = [.mouseMoved, .leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp, .otherMouseDown, .otherMouseUp, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged, .scrollWheel, .keyDown, .keyUp]
        let mask = kinds.reduce(CGEventMask(0)) { $0 | (1 << $1.rawValue) }
        let made = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: mask, callback: { _, type, event, _ in Taps.on(type, event) }, userInfo: nil)
        guard let made else { if !said { said = true; Out.say(["ev": "nohook"]) }; return }
        port = made
        let t = Thread {
            CFRunLoopAddSource(CFRunLoopGetCurrent(), CFMachPortCreateRunLoopSource(nil, made, 0), .commonModes)
            CGEvent.tapEnable(tap: made, enable: true)
            S.tapped = true
            CFRunLoopRun()
        }
        t.qualityOfService = .userInteractive
        t.start()
    }
    /** macOS takes a watcher away that once was too slow, and says nothing. */
    static func stillWatching() { if let p = port, !CGEvent.tapIsEnabled(tap: p) { CGEvent.tapEnable(tap: p, enable: true) } }

    static func took() {
        S.lastUser = now()
        if !S.armed || S.stopped || !S.watching || S.taken { return }
        Out.say(["ev": "taken"]) // said first, so it is read before the step that fails because of it
        S.taken = true
    }
    @Shared static var elsewhere = false
    private static func isElsewhere() { if S.armed && !S.stopped && !S.watching && !elsewhere { elsewhere = true; Out.say(["ev": "elsewhere"]) } }

    private static func on(_ type: CGEventType, _ event: CGEvent) -> Unmanaged<CGEvent>? {
        let pass = Unmanaged.passUnretained(event)
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput { if let p = port { CGEvent.tapEnable(tap: p, enable: true) }; return pass }
        if !S.armed || event.getIntegerValueField(.eventSourceUserData) == S.mine { return pass }
        switch type {
        case .keyDown, .keyUp: return key(type == .keyDown, event) ? nil : pass
        case .mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged:
            if !S.watching { return pass }
            // A nudge of the desk is not taking over: 12 points within half a second are.
            let t = now(), p = event.location
            if !haveMoved || t - moveFrom > 500 { haveMoved = true; moveFrom = t; moved = p }
            if abs(p.x - moved.x) + abs(p.y - moved.y) > 12 || S.taken { haveMoved = false; if S.taken { S.lastUser = t } else if !Windows.ownAt(p) { took() } }
        default:
            tookAt = -1
            if Windows.ownAt(event.location) { return pass }
            if S.watching { took() } else if type != .scrollWheel { isElsewhere() }
        }
        return pass
    }
    /** True: the key is kept from the program in front. */
    private static func key(_ down: Bool, _ event: CGEvent) -> Bool {
        let code = event.getIntegerValueField(.keyboardEventKeycode), inOwn = Apps.isOwn(Apps.front())
        if inOwn && going == 0 { ownKeyAt = now() }
        if code != 53 && (going > 0 || (!inOwn && tookAt >= 0 && now() - tookAt < 4000 && now() - ownKeyAt < 8000)), let copy = event.copy() {
            count(1)
            ownKeyAt = now()
            took()
            back.async {
                let to = tookFrom
                if Apps.active() != to { rest(40) } // a letter of Dive's that is on its way still arrives where it belongs
                if Apps.bring(to) { copy.setIntegerValueField(.eventSourceUserData, value: S.mine); copy.post(tap: .cghidEventTap); rest(8) }
                count(-1)
            }
            return true
        }
        if inOwn { return false }
        if code == 53 && down && event.getIntegerValueField(.keyboardEventAutorepeat) == 0 {
            let t = now()
            if escAt != 0 && t - escAt < 1000 { escAt = 0; if !S.stopped { S.stopped = true; Out.say(["ev": "stop"]) } } else { escAt = t }
        }
        if down { took(); isElsewhere() }
        return false
    }
    /** Remembers the program the user works in, and says when they have let go for a moment. */
    static func pulse() {
        while true {
            rest(120)
            let f = Apps.active()
            if f != 0 && !Apps.isOwn(f) { S.lastOutside = f; if S.armed && Access.control { AX.wake(f) } }
            if S.armed { stillWatching() }
            if S.taken && now() - S.lastUser > 1500 && !CGEventSource.buttonState(.combinedSessionState, button: .left) && !CGEventSource.buttonState(.combinedSessionState, button: .right) { Out.say(["ev": "idle"]); S.taken = false }
        }
    }
}

// ---------- passwords on the screen ----------
// A picture shows the whole screen, not only the window in front. So this looks many times a second whether a window that holds passwords can be
// seen anywhere, and remembers when it last could: a picture was taken a moment before anybody asks about it.
enum Secrets {
    private static let lock = NSRecursiveLock()
    private static var apps: NSRegularExpression?, titles: NSRegularExpression?
    private static var since = -1.0, at = -1.0, scanned = -1.0, name = ""

    static func guardWith(_ a: String, _ t: String) throws {
        let started = lock.withLock { apps != nil }
        let one = try NSRegularExpression(pattern: a, options: .caseInsensitive), two = try NSRegularExpression(pattern: t, options: .caseInsensitive)
        lock.withLock { apps = one; titles = two }
        if started { return }
        let looking = Thread { var i = 0; while true { autoreleasepool { try? scan() }; i += 1; if i % 50 == 0 { Apps.forget(); tidy() }; rest(100) } }
        looking.start()
    }
    private static func hits(_ r: NSRegularExpression?, _ s: String) -> Bool { !s.isEmpty && r?.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil }

    /** Without this permission macOS keeps the titles of all windows to itself. */
    private static func allowed() throws { if !Access.screen { throw Problem("macOS does not let IMPEX see the screen yet.") } }
    private static func scan() throws {
        try allowed()
        let found = inSight()
        lock.withLock {
            let t = now()
            if since < 0 || t - scanned > 1000 { since = t } // the computer slept, or this did not run: nobody knows
            scanned = t
            if let found { at = t; name = found }
        }
    }

    // The page of saved passwords can be called only "Settings", and a browser's little window for an extension has no title: which page it is
    // says the document in it. It is asked beside the looking, again and again, and once more for each picture.
    private final class Page { let title: String, first = now(), pid: pid_t; var says: String?, asked = -100_000.0, took = 0.0, busy = false; init(_ t: String, _ p: pid_t) { title = t; pid = p } }
    private static var pages: [CGWindowID: Page] = [:]
    private static let settingsPage = try! NSRegularExpression(pattern: #"^\W*(?:Settings|Einstellungen|Configuraci|Param|Impostazioni|Instellingen|Configura|Extensions?\b|New Tab)"#)
    private static let passwordAddress = try! NSRegularExpression(pattern: #"^(?:edge|chrome|brave|opera|vivaldi|about):(?://)?(?:settings/.*(?:password|payment|wallet)|password-manager|wallet|logins)"#
        + "|^(?:chrome-)?extension://(?:nngceckbapebfimnlniiiahkandclblb|jbkfoedolllekgbhcbcoahefnbanhhlh|aeblfdkhhhdcdjpifhhbdiojplfjncoa|dppgmdbiimibapkepcbdbmkaabgiofem|hdokiejnpimakedhajhdlcegeplioahd|bbcinlkgjjkejfdpemiealijmmooekmp|fdjamakpfbbddfjaooikfcpapjohcfmg|bfogiafebfohielmmehodmfbbebbbpei|fooolghllnmhmmndgjiamiiodkpenpbb|pnlccmojcmeohlpggmfnbbiapkmbliob|ghmbeldphafepmbegfdlkpapadhbakde|oboonakemofpalcgghocfoadofidjkkk)"
        + "|^safari-web-extension://", options: .caseInsensitive)
    private static let others = ["org.mozilla.", "com.apple.safari", "app.zen-browser.", "org.torproject.", "com.duckduckgo.", "net.waterfox.", "io.gitlab.librewolf", "one.ablaze.floorp", "com.kagi."]
    static func isBrowser(_ pid: pid_t) -> Bool { let b = Apps.of(pid).bundle; return AX.chromium.contains(b) || others.contains(where: b.hasPrefix) }
    private static func page(_ w: Win) -> Page? {
        let title = w.title ?? ""
        if title.isEmpty ? w.frame.width < 140 || w.frame.height < 100 : !hits(settingsPage, title) { return nil }
        if !isBrowser(w.pid) { return nil }
        return lock.withLock {
            let p: Page
            if let old = pages[w.id], old.title == title { p = old } else { p = Page(title, w.pid); pages[w.id] = p }
            if !p.busy && now() - p.asked > max(p.says == nil ? 100 : 700, p.took * 4) { ask(w.id, p) }
            return p
        }
    }
    private static func ask(_ id: CGWindowID, _ p: Page) {
        if p.busy { return }
        p.busy = true
        let began = now()
        DispatchQueue.global().async {
            var says = Access.control ? passwords(id, p.pid) : "?" // nobody can say then that there are none
            if says == "..." { says = now() - p.first < 3000 ? nil : "" } // its page is not there yet, or it has none
            lock.withLock {
                p.says = says
                if let s = says, !s.isEmpty { at = max(at, now()); name = s }
                p.took = now() - began; p.asked = began; p.busy = false
            }
        }
    }
    private static func passwords(_ id: CGWindowID, _ pid: pid_t) -> String? {
        AX.wake(pid)
        guard let w = AX.window(pid, id) else { return Windows.one(id) == nil ? "" : "..." }
        var blank = true, own = false, page = false
        for n in AX.flat(w, cap: 1200, until: now() + 3000, into: { $0.role != "AXWebArea" }) {
            if n.role != "AXWebArea" { own = own || ["AXTable", "AXOutline", "AXList", "AXStaticText"].contains(n.role); continue }
            page = true
            let title = AX.name(n), address = (AX.get(n.e, "AXURL") as? NSURL)?.absoluteString ?? ""
            if hits(titles, title) || hits(apps, title) || hits(passwordAddress, address) { return title.isEmpty ? "passwords" : title }
            if !title.isEmpty || !address.isEmpty { blank = false }
        }
        return blank && !(own && !page && Apps.of(pid).bundle.hasPrefix("com.apple.")) ? "..." : "" // Safari's own list of suggestions holds no page
    }
    private static func tidy() { let there = Set(Windows.all().map(\.id)); lock.withLock { pages = pages.filter { there.contains($0.key) } } }

    private static func sees(_ r: CGRect) -> Bool { !r.isNull && r.width > 12 && r.height > 12 }
    /** The parts of `r` that `by` does not cover. */
    private static func less(_ r: CGRect, _ by: CGRect) -> [CGRect] {
        let i = r.intersection(by)
        if i.isNull || i.isEmpty { return [r] }
        return [CGRect(x: r.minX, y: r.minY, width: r.width, height: i.minY - r.minY), CGRect(x: r.minX, y: i.maxY, width: r.width, height: r.maxY - i.maxY),
                CGRect(x: r.minX, y: i.minY, width: i.minX - r.minX, height: i.height), CGRect(x: i.maxX, y: i.minY, width: r.maxX - i.maxX, height: i.height)].filter { $0.width > 0 && $0.height > 0 }
    }
    private static let seeThrough: Set<String> = ["com.apple.terminal", "com.googlecode.iterm2", "com.mitchellh.ghostty", "net.kovidgoyal.kitty", "dev.warp.warp-stable", "com.github.wez.wezterm", "org.alacritty", "co.zeit.hyper"]
    private static func secret(_ w: Win) -> String? {
        let a = Apps.of(w.pid)
        if (24...26).contains(w.layer) && w.frame.height <= 44 { return nil } // its sign in the menu bar shows nothing
        if hits(apps, a.app) || hits(titles, w.title ?? "") { return a.app.isEmpty ? w.title ?? "passwords" : a.app }
        return nil
    }
    private static let dockLayer = Int(CGWindowLevelForKey(.dockWindow))
    /** The first window with passwords of which a part can be seen: from the front to the back, less what stands before it. */
    private static func inSight() -> String? {
        var before: [CGRect] = []
        let screens = Windows.screens(), list = Windows.all()
        var overview = false
        for w in list where w.alpha > 0 && sees(w.frame) {
            let p = page(w), app = Apps.of(w.pid)
            // Mission Control shows every window, also those behind others. The Dock itself is a window over the whole screen too, always, at its own height.
            if app.bundle == "com.apple.dock" && w.layer > 0 && w.layer < 24 && w.layer != dockLayer && screens.contains(where: { abs($0.width - w.frame.width) < 2 && abs($0.height - w.frame.height) < 2 }) { overview = true }
            if let s = secret(w) ?? (p?.says.flatMap { $0.isEmpty ? nil : $0 }) {
                var left = [w.frame]
                for b in before { left = left.flatMap { less($0, b) } }
                if overview || left.contains(where: sees) { return s }
            }
            // Only a window that is surely not see-through hides what is behind it.
            if w.layer == 0 && w.alpha >= 1 && !Apps.isOwn(w.pid) && !seeThrough.contains(app.bundle) { before.append(w.frame.insetBy(dx: 6, dy: 6)) }
        }
        return nil
    }
    /** Could passwords be seen at any time from `from` (milliseconds since 1970) until now? Only somebody who looked all that time can say. */
    static func see(_ from: Double) throws -> Map {
        if lock.withLock({ apps == nil }) { throw Problem("It was not told what to look for.") }
        let asked = now()
        try scan()
        while true { // the picture was taken before this question: each page says once more, from now on, what it shows
            let there = Set(Windows.all().map(\.id))
            let open = lock.withLock { pages.filter { there.contains($0.key) && ($0.value.says == nil || $0.value.asked < asked) } }
            if open.isEmpty { break }
            if now() - asked > 3500 { throw Problem("A window did not say yet what it shows.") }
            lock.withLock { for (id, p) in open where !p.busy && (p.asked < asked || now() - p.asked > 100) { ask(id, p) } }
            rest(10)
        }
        return try lock.withLock {
            let start = now() - max(0, Date().timeIntervalSince1970 * 1000 - from)
            if at >= 0 && at >= min(start, asked) { return ["secret": name] }
            if since < 0 || since > start { throw Problem("It has not looked for that long.") }
            return ["secret": ""]
        }
    }
}

// ---------- what is on the screen ----------
struct Node {
    let e: AXUIElement
    let role: String, subrole: String, title: String, says: String, holder: String, value: AnyObject?, frame: CGRect, on: Bool, children: [AXUIElement]
}
enum AX {
    static let chromium: Set<String> = ["com.google.chrome", "com.google.chrome.beta", "com.google.chrome.canary", "org.chromium.chromium", "com.microsoft.edgemac", "com.microsoft.edgemac.beta", "com.brave.browser", "com.operasoftware.opera", "com.operasoftware.operagx", "com.vivaldi.vivaldi", "company.thebrowser.browser", "company.thebrowser.dia", "ai.perplexity.comet", "com.openai.atlas"]
    private typealias WindowOf = @convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError
    private static let windowOf = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "_AXUIElementGetWindow").map { unsafeBitCast($0, to: WindowOf.self) }
    static func id(_ e: AXUIElement) -> CGWindowID { var n: CGWindowID = 0; return windowOf?(e, &n) == .success ? n : 0 }
    static func pid(_ e: AXUIElement) -> pid_t { var p: pid_t = 0; return AXUIElementGetPid(e, &p) == .success ? p : 0 }

    static func get(_ e: AXUIElement, _ name: String) -> AnyObject? { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil }
    static func element(_ v: AnyObject?) -> AXUIElement? { v.flatMap { CFGetTypeID($0) == AXUIElementGetTypeID() ? ($0 as! AXUIElement) : nil } }
    static func elements(_ v: AnyObject?) -> [AXUIElement] { (v as? [AnyObject])?.compactMap(element) ?? [] }
    static func parent(_ e: AXUIElement) -> AXUIElement? { element(get(e, kAXParentAttribute)) }

    // Chromium's programs describe their pages only once somebody asks for it.
    private static let waking = NSLock()
    private static var awake: [pid_t: (first: Double, last: Double, heard: Double, listens: Bool)] = [:]
    static func wake(_ pid: pid_t) {
        waking.lock()
        let t = now()
        var a = awake[pid] ?? (t, -100_000, -100_000, false)
        // Again and again at first: a browser that is only just starting does not hear it yet.
        let ask = t - a.first < 20_000 && t - a.last > 700
        if ask { a.last = t; awake[pid] = a }
        waking.unlock()
        let b = Apps.of(pid).bundle
        if !ask || b.hasPrefix("com.apple.") || Apps.isOwn(pid) { return }
        let app = AXUIElementCreateApplication(pid)
        let listens = AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success
        if chromium.contains(b) { AXUIElementSetAttributeValue(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue) }
        // A program without pages is not waited for.
        waking.lock()
        if var a = awake[pid], listens && !a.listens || a.heard < 0 && Secrets.isBrowser(pid) { a.heard = now(); a.listens = listens; awake[pid] = a }
        waking.unlock()
    }
    static func justWoke(_ pid: pid_t) -> Bool { waking.lock(); defer { waking.unlock() }; return now() - (awake[pid]?.heard ?? -100_000) < 4000 }

    private static let wanted = [kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXPlaceholderValueAttribute, kAXValueAttribute, kAXPositionAttribute, kAXSizeAttribute, kAXEnabledAttribute, kAXChildrenAttribute]
    static func node(_ e: AXUIElement) -> Node? {
        var all: CFArray?
        guard AXUIElementCopyMultipleAttributeValues(e, wanted as CFArray, [], &all) == .success, let v = all as? [AnyObject], v.count == wanted.count else { return nil }
        func at(_ i: Int) -> AnyObject? { let x = v[i]; return x is NSNull || (CFGetTypeID(x) == AXValueGetTypeID() && AXValueGetType(x as! AXValue) == .axError) ? nil : x }
        guard let role = at(0) as? String else { return nil }
        var p = CGPoint.zero, s = CGSize.zero
        if let x = at(6), CFGetTypeID(x) == AXValueGetTypeID() { AXValueGetValue(x as! AXValue, .cgPoint, &p) }
        if let x = at(7), CFGetTypeID(x) == AXValueGetTypeID() { AXValueGetValue(x as! AXValue, .cgSize, &s) }
        return Node(e: e, role: role, subrole: at(1) as? String ?? "", title: clean(at(2) as? String), says: clean(at(3) as? String), holder: clean(at(4) as? String), value: at(5), frame: CGRect(origin: p, size: s), on: (at(8) as? NSNumber)?.boolValue ?? true, children: elements(at(9)))
    }
    static func secure(_ n: Node) -> Bool { n.subrole == "AXSecureTextField" || n.role == "AXSecureTextField" }

    /** The kind of thing, in the words of Windows' reader. */
    static func kind(_ n: Node) -> String {
        switch n.role {
        case "AXButton", "AXDockItem", "AXDisclosureTriangle", "AXColorWell": return n.subrole == "AXTabButton" ? "TabItem" : "Button"
        case "AXMenuButton": return "SplitButton"
        case "AXPopUpButton", "AXComboBox": return "ComboBox"
        case "AXCheckBox", "AXSwitch", "AXToggle": return "CheckBox"
        case "AXRadioButton": return n.subrole == "AXTabButton" ? "TabItem" : "RadioButton"
        case "AXTextField", "AXSecureTextField", "AXSearchField", "AXDateField", "AXTimeField": return "Edit"
        case "AXTextArea": return isTerminal(n.e) ? "Document" : "Edit"
        case "AXLink": return "Hyperlink"
        case "AXMenuItem", "AXMenuBarItem", "AXMenuExtra": return "MenuItem"
        case "AXMenu": return "Menu"
        case "AXMenuBar": return "MenuBar"
        case "AXStaticText", "AXHeading": return "Text"
        case "AXImage": return "Image"
        case "AXWebArea": return "Document"
        case "AXRow": return n.subrole == "AXOutlineRow" ? "TreeItem" : "DataItem"
        case "AXCell": return "DataItem"
        case "AXSlider": return "Slider"
        case "AXIncrementor": return "Spinner"
        case "AXWindow", "AXSheet", "AXDrawer", "AXDialog": return "Window"
        case "AXGroup", "AXRadioGroup", "AXSplitGroup": return "Group"
        case "AXScrollArea", "AXLayoutArea", "AXBrowser", "AXApplication": return "Pane"
        case "AXList": return "List"
        case "AXTable", "AXGrid": return "Table"
        case "AXOutline": return "Tree"
        case "AXToolbar": return "ToolBar"
        case "AXTabGroup": return "Tab"
        case "AXScrollBar": return "ScrollBar"
        case "AXValueIndicator", "AXHandle", "AXSplitter", "AXGrowArea": return "Thumb"
        default: return "Custom"
        }
    }
    private static let terminals: Set<String> = ["com.apple.terminal", "com.googlecode.iterm2", "com.mitchellh.ghostty", "dev.warp.warp-stable"]
    private static func isTerminal(_ e: AXUIElement) -> Bool { terminals.contains(Apps.of(pid(e)).bundle) }
    static let pressable: Set<String> = ["Button", "SplitButton", "Hyperlink", "MenuItem", "TabItem", "CheckBox", "RadioButton", "ComboBox", "ListItem", "TreeItem", "Edit", "DataItem", "HeaderItem", "Slider", "Spinner"]

    private static let signs = ["AXCloseButton": "Close", "AXMinimizeButton": "Minimize", "AXZoomButton": "Zoom", "AXFullScreenButton": "Full screen"]
    static func name(_ n: Node) -> String {
        if let s = signs[n.subrole] { return s }
        let kind = kind(n), value = clean(n.value as? String)
        if kind == "Text" { return value.isEmpty ? n.title.isEmpty ? n.says : n.title : value }
        if !n.title.isEmpty { return n.title }
        if !n.says.isEmpty { return n.says }
        if let t = element(get(n.e, kAXTitleUIElementAttribute)), let l = node(t) { let s = l.title.isEmpty ? clean(l.value as? String) : l.title; if !s.isEmpty { return s } }
        if kind == "Edit" { return n.holder }
        if n.role == "AXPopUpButton" { return value }
        if ["Hyperlink", "Button", "SplitButton", "DataItem", "TreeItem", "TabItem", "MenuItem", "CheckBox", "RadioButton"].contains(kind) { return words(n) }
        return ""
    }
    /** The words that stand in it. */
    static func words(_ n: Node, most: Int = 8) -> String {
        let all = flat(n.e, cap: 60, until: now() + 400).dropFirst()
        // In a row with words the name of its picture says nothing ("Arrow Down Circle"). On a button it can be all that says "Delete".
        let row = ["TreeItem", "DataItem"].contains(kind(n)) && all.contains { kind($0) == "Text" }
        var said: [String] = []
        for k in all where said.count < most {
            let field = k.role == "AXTextField", type = kind(k)
            if field ? secure(k) : type != "Text" && (type != "Image" || row) { continue }
            let s = field ? clean(k.value as? String) : name(k)
            if !s.isEmpty { said.append(s) }
        }
        return clean(said.joined(separator: " "))
    }

    /** A thing and everything in it, in the order in which it stands there. Of long lists only what can be seen; of closed menus nothing. */
    static func flat(_ from: AXUIElement, cap: Int = 1500, until: Double = .infinity, into: (Node) -> Bool = { _ in true }) -> [Node] {
        var out: [Node] = [], left = [from]
        while let e = left.popLast(), out.count < cap, now() < until {
            guard let n = node(e) else { continue }
            out.append(n)
            if !into(n) { continue }
            var kids = n.children
            if ["AXTable", "AXOutline"].contains(n.role) { let seen = elements(get(e, "AXVisibleRows")); if !seen.isEmpty { kids = seen } }
            else if n.role == "AXList" && kids.count > 60 { let seen = elements(get(e, "AXVisibleChildren")); if !seen.isEmpty { kids = seen } }
            if n.role == "AXMenu" && n.frame.height < 4 { continue }
            left.append(contentsOf: kids.reversed())
        }
        return out
    }

    static func window(_ pid: pid_t, _ id: CGWindowID) -> AXUIElement? {
        let app = AXUIElementCreateApplication(pid), all = elements(get(app, kAXWindowsAttribute))
        return all.first { self.id($0) == id } ?? elements(get(app, kAXChildrenAttribute)).first { self.id($0) == id }
    }
    static func top(_ e: AXUIElement) -> AXUIElement? { element(get(e, "AXTopLevelUIElement")) ?? element(get(e, kAXWindowAttribute)) }
    /** The window of this program that has the keyboard. */
    static func focusedWindow(_ pid: pid_t) -> AXUIElement? {
        let app = AXUIElementCreateApplication(pid)
        if let f = element(get(app, kAXFocusedUIElementAttribute)), let t = top(f) { return t }
        return element(get(app, kAXFocusedWindowAttribute)) ?? element(get(app, kAXMainWindowAttribute))
    }
    /** The button that enter presses in the window with the keyboard, also when something else has the keyboard. */
    static func pressedByEnter(_ pid: pid_t) -> String? {
        guard let w = focusedWindow(pid) else { return nil }
        for x in [elements(get(w, kAXChildrenAttribute)).first { get($0, kAXRoleAttribute) as? String == "AXSheet" }, w] {
            if let x, let b = element(get(x, kAXDefaultButtonAttribute)), get(b, kAXEnabledAttribute) as? Bool != false, let n = node(b) { let s = name(n); return cut(s.isEmpty ? "OK" : s, 200) }
        }
        return nil
    }
    /** The box in which a file is chosen has no title on a Mac; the rules know it by the one it has on Windows. */
    static func title(_ w: AXUIElement) -> String {
        let id = get(w, "AXIdentifier") as? String ?? ""
        if id == "open-panel" { return "Open" }
        if id == "save-panel" { return "Save as" }
        let t = clean(get(w, kAXTitleAttribute) as? String)
        if t.isEmpty, get(w, kAXRoleAttribute) as? String == "AXSheet", let over = parent(w) { return clean(get(over, kAXTitleAttribute) as? String) }
        return t
    }

    /** The open menu of this program, by the window it is drawn in. */
    static func menu(_ pid: pid_t) -> AXUIElement? {
        for w in Windows.all() where w.pid == pid && w.layer == 101 && w.frame.width > 20 {
            var e: AXUIElement?
            for dy in [12.0, 24, 40] where dy < w.frame.height {
                AXUIElementCopyElementAtPosition(AXUIElementCreateApplication(pid), Float(w.frame.midX), Float(w.frame.minY + dy), &e)
                for _ in 0..<4 { guard let x = e else { break }; if get(x, kAXRoleAttribute) as? String == "AXMenu" { return x }; e = parent(x) }
            }
        }
        return nil
    }
    /** What has the keyboard: in an open menu its chosen entry, in a list the chosen one. */
    static func focused() -> AXUIElement? {
        let pid = Apps.active()
        if pid == 0 { return nil }
        if let m = menu(pid) { return elements(get(m, "AXSelectedChildren")).first ?? m }
        let app = AXUIElementCreateApplication(pid)
        guard let f = element(get(app, kAXFocusedUIElementAttribute)) else { return focusedWindow(pid) }
        if let role = get(f, kAXRoleAttribute) as? String, ["AXList", "AXTable", "AXOutline", "AXBrowser", "AXGroup", "AXScrollArea"].contains(role) {
            return elements(get(f, "AXSelectedRows")).first ?? elements(get(f, "AXSelectedChildren")).first ?? f
        }
        return f
    }

    // ---------- one thing ----------
    @Shared static var files: [String: String] = [:] // what lies in the folders that were looked at: the name and where it is
    private static func file(_ e: AXUIElement, _ pid: pid_t) -> String? {
        if Apps.of(pid).bundle != "com.apple.finder" { return nil }
        var x: AXUIElement? = e
        for _ in 0..<5 {
            guard let y = x else { return nil }
            let role = get(y, kAXRoleAttribute) as? String ?? ""
            if ["AXWindow", "AXScrollArea", "AXOutline", "AXTable", "AXBrowser", "AXToolbar", "AXSplitGroup"].contains(role) { return nil }
            var u = get(y, "AXURL") as? NSURL
            if u == nil && ["AXRow", "AXCell"].contains(role) { u = flat(y, cap: 14, until: now() + 300).lazy.compactMap { get($0.e, "AXURL") as? NSURL }.first }
            // In a folder of pictures the one that is chosen is a group around the picture that knows its file.
            if u == nil && role == "AXGroup", let g = node(y), small(g), g.children.count <= 3 { u = g.children.lazy.compactMap { get($0, "AXURL") as? NSURL }.first }
            if let u, u.isFileURL, let p = u.path { return u.hasDirectoryPath ? p + "/" : p }
            x = parent(y)
        }
        return nil
    }
    private static func small(_ n: Node) -> Bool { n.frame.height > 0 && n.frame.height < 260 }
    static func pick(_ e: AXUIElement) -> (best: Node, above: [Node], press: Bool)? {
        var above: [Node] = [], best: Int?
        var x: AXUIElement? = e
        for i in 0..<6 {
            guard let y = x, let n = node(y), n.role != "AXApplication" else { break }
            above.append(n)
            if best == nil && pressable.contains(kind(n)) && (i == 0 || small(n)) { best = i }
            if let b = best, above.count - b > 3 { break }
            x = parent(y)
        }
        guard let hit = above.first else { return nil }
        return (best.map { above[$0] } ?? hit, above, best != nil)
    }
    static func read(_ e: AXUIElement?, written: Bool = false) -> Map? {
        guard let e, let (c, above, can) = pick(e) else { return nil }
        var kind = kind(c), name = cut(name(c), 200), m: Map = [:]
        let around = above.filter { !CFEqual($0.e, c.e) }.map { self.name($0) }.filter { !$0.isEmpty && $0.count <= 200 }
        let secret = secure(c) || secure(above[0]), pid = pid(e)
        var press = can
        if !(written && kind == "Edit"), let path = file(e, pid) { // not while its name is being changed
            kind = "ListItem"; press = true
            name = (path as NSString).lastPathComponent
            var f = files; if f.count > 400 { f.removeAll() }; f[name] = path; files = f
        }
        // An entry of an open list to choose from.
        if kind == "MenuItem" && above.contains(where: { $0.role == "AXPopUpButton" }) { kind = "ListItem"; m["choice"] = true }
        m["name"] = name; m["type"] = kind; m["around"] = around; m["pressable"] = press
        if secret { m["password"] = true }
        if c.frame.width > 0 { m["left"] = Double(c.frame.minX); m["top"] = Double(c.frame.minY); m["w"] = Int(c.frame.width); m["h"] = Int(c.frame.height); m["high"] = Int(c.frame.height) }
        if name.filter({ $0.isLetter || $0.isNumber }).count <= 2 && kind != "Document" { let tip = clean(get(c.e, kAXHelpAttribute) as? String); if !tip.isEmpty { m["tip"] = cut(tip, 200) } }
        if c.role == "AXWebArea" { var can = DarwinBoolean(false); if AXUIElementIsAttributeSettable(c.e, kAXValueAttribute as CFString, &can) != .success || !can.boolValue { m["fixed"] = true } }
        if kind == "Edit" { m["lines"] = c.role == "AXTextArea" }
        if kind == "ComboBox" { m["options"] = [String]() } // no key chooses in a closed list on a Mac: it opens, and then its entries are there
        if written && !secret, let v = self.written(c, kind) { m["value"] = cut(v, 2000) }
        return m
    }
    /** What stands in a field; nil: it does not say. */
    static func written(_ n: Node, _ kind: String) -> String? {
        if secure(n) || kind == "Document" || name(n).range(of: "passw", options: .caseInsensitive) != nil { return nil }
        if ["Edit", "ComboBox", "Spinner"].contains(kind) { return clean(n.value as? String) }
        return ["Group", "Custom", "Pane"].contains(kind) ? cut(words(n, most: 40), 2000) : nil
    }

    // ---------- at a place ----------
    static func under(_ p: CGPoint, words: Bool = true) -> AXUIElement? {
        guard let w = Windows.at(p) else { return hit(system, p) }
        if Apps.isOwn(w.pid) { return hit(AXUIElementCreateApplication(w.pid), p) }
        wake(w.pid)
        let app = AXUIElementCreateApplication(w.pid), apple = Apps.of(w.pid).bundle.hasPrefix("com.apple.")
        var e = hit(app, p)
        // Chromium first gives what it found the last time, and asks the page meanwhile.
        if words && !apple { rest(40); e = hit(app, p) }
        for _ in 0..<12 where words && !apple && justWoke(w.pid) { // it has just been asked to describe its page for the first time
            guard let x = e, let n = node(x), ["Document", "Group", "Pane", "Window", "Custom"].contains(kind(n)), n.children.isEmpty || n.role != "AXWebArea" && !inPage(x) else { break }
            rest(150); e = hit(app, p)
        }
        if e == nil { e = hit(system, p); if let x = e, Apps.isOwn(pid(x)) { return nil } }
        guard let x = e, let n = node(x) else { return e }
        let holders = ["Pane", "Window", "Group", "Custom", "Menu", "List", "Tab", "ToolBar"]
        if inPage(x) { return words && ["Document", "Text", "Group"].contains(kind(n)) ? tickBeside(p, app) ?? x : x }
        return holders.contains(kind(n)) ? inside(n, p) ?? x : x
    }
    private static let system = AXUIElementCreateSystemWide()
    private static func hit(_ app: AXUIElement, _ p: CGPoint) -> AXUIElement? { var e: AXUIElement?; return AXUIElementCopyElementAtPosition(app, Float(p.x), Float(p.y), &e) == .success ? e : nil }
    static func inPage(_ e: AXUIElement) -> Bool {
        var x: AXUIElement? = e
        for _ in 0..<40 { guard let y = x, let r = get(y, kAXRoleAttribute) as? String else { return false }; if r == "AXWebArea" { return true }; if r == "AXWindow" { return false }; x = parent(y) }
        return false
    }
    /** The smallest thing in here that can be pressed at this place. */
    private static func inside(_ from: Node, _ p: CGPoint) -> AXUIElement? {
        var best: Node?, left = from.children, n = 0
        while let e = left.popLast(), n < 300 {
            n += 1
            guard let k = node(e), k.role != "AXWebArea", k.frame.isEmpty || k.frame.contains(p) else { continue }
            left.append(contentsOf: k.children)
            if k.frame.isEmpty || !pressable.contains(kind(k)) { continue }
            if let b = best, b.frame.width * b.frame.height < k.frame.width * k.frame.height { continue }
            best = k
        }
        return best?.e
    }
    /** A click on the words of a tick box in a page ticks it. */
    private static func tickBeside(_ p: CGPoint, _ app: AXUIElement) -> AXUIElement? {
        for side in [-1.0, 1] { for d in stride(from: 16.0, through: 240, by: 16) {
            guard let e = hit(app, CGPoint(x: p.x + side * d, y: p.y)), let n = node(e) else { break }
            let k = kind(n)
            if k == "CheckBox" || k == "RadioButton" { return e }
            if !["Document", "Text", "Group"].contains(k) { break }
        } }
        return nil
    }
    private static let filler: Set<String> = ["the", "button", "link", "icon", "field", "box", "tab", "menu", "item", "entry", "text", "bar", "row", "and", "for", "with"]
    static func alike(_ name: String, _ aim: String) -> Bool {
        // Whole words, never letters inside of one: "1" is not "12" and "2x + 3" is not "2x - 3", or a click on one answer of a test goes to its neighbour.
        let name = name.trimmingCharacters(in: .whitespaces), aim = aim.trimmingCharacters(in: .whitespaces)
        if name.isEmpty || aim.isEmpty { return false }
        let n = wordsOf(name), a = wordsOf(aim)
        if n.isEmpty || a.isEmpty { return name == aim || aim.split(separator: " ").contains { String($0) == name } }
        // Chinese and Japanese write no spaces between words.
        if name.count > 1 && aim.count > 1 && name.unicodeScalars.contains(where: { $0.value >= 0x2E80 }) && (aim.contains(name) || name.contains(aim)) { return true }
        let numbers = a.filter(isNumber)
        // "answer 3 of question 2" says two numbers: which one is on the button nobody knows.
        if n.count == 1 && isNumber(n[0]) && Set(numbers).count > 1 { return false }
        if holds(a, n) || holds(n, a) { return true }
        if numbers.contains(where: { !n.contains($0) }) || n.filter(isSign) != a.filter(isSign) { return false }
        let words = a.filter { $0.count > 2 && !isNumber($0) && !filler.contains($0) }
        return !words.isEmpty && words.filter { w in n.contains { $0 == w || (w.count > 3 && $0.hasPrefix(w)) } }.count * 2 > words.count
    }
    /** Words, numbers ("2x" is one) and the signs of a formula; "A" is an answer, "a" only a word. */
    private static let wordly = try! NSRegularExpression(pattern: "[×÷≤≥≠√±²³¹⁰⁴-⁹]|(?<!(?:[Cc]trl|[Aa]lt|[Ss]hift|[Cc]md)\\s?)[+^=<>*](?=\\s{0,2}(?:[\\p{N}(√=+-]|\\p{L}(?!\\p{L})))|(?<=(?:[\\p{N})²³]|\\p{N}\\p{L}{1,3}|(?<!\\p{L})\\p{L})\\s{0,2})[-/](?=\\s{0,2}(?:[\\p{N}(√=+-]|\\p{L}(?!\\p{L})))|(?<![\\p{L}\\p{N}])-(?=[\\p{N}(√]|\\p{L}(?!\\p{L}))|(?<=\\d\\s?)%|(?<=[\\p{N})]|(?<!\\p{L})\\p{L})\\(|\\d+(?:[.,/:]\\d+)*\\p{L}{0,3}(?!\\p{L})|\\d+(?:[.,/:]\\d+)*|\\p{L}+")
    private static func wordsOf(_ s: String) -> [String] {
        let plain = s.replacingOccurrences(of: "\u{2212}", with: "-").replacingOccurrences(of: "\u{2013}", with: "-") as NSString
        return wordly.matches(in: plain as String, range: NSRange(location: 0, length: plain.length)).map { let w = plain.substring(with: $0.range); return w == "A" ? w : w.lowercased() }
    }
    private static func isNumber(_ w: String) -> Bool { w.unicodeScalars.first.map { CharacterSet.decimalDigits.contains($0) } ?? false }
    private static func isSign(_ w: String) -> Bool { !isNumber(w) && !(w.unicodeScalars.first.map { CharacterSet.letters.contains($0) } ?? false) }
    /** All of `part` in one piece. A formula is no part of a longer one; only what stands behind its "=" is. */
    private static func holds(_ all: [String], _ part: [String]) -> Bool {
        if part.count > all.count { return false }
        let more = all.filter(isSign).count - part.filter(isSign).count
        for i in 0...(all.count - part.count) where Array(all[i..<(i + part.count)]) == part {
            if more == 0 || (more == 1 && i > 0 && all[i - 1] == "=" && i + part.count == all.count) { return true }
        }
        return false
    }
    static func at(_ x: Int, _ y: Int, _ near: String) -> Map {
        let p = CGPoint(x: x, y: y)
        var e = under(p)
        let here = read(e)
        var m = here ?? ["name": "", "type": "", "around": [String](), "pressable": false], place = p
        m["x"] = x; m["y"] = y
        // The model points a little beside a small thing now and then: look for what it named, close by.
        if !near.isEmpty, let here, !(here["pressable"] as! Bool && alike(here["name"] as! String, near)) {
            let until = now() + 900
            search: for r in [14.0, 28, 44] { for d in 0..<8 {
                if now() > until { break search }
                let turn: Double = Double(d) * Double.pi / 4, qx: Double = Double(p.x) + Double(r) * cos(turn), qy: Double = Double(p.y) + Double(r) * sin(turn), q = CGPoint(x: qx.rounded(), y: qy.rounded())
                if Windows.ownAt(q) { continue }
                let there = under(q, words: false)
                guard var c = read(there), c["pressable"] as! Bool, alike(c["name"] as! String, near) else { continue }
                place = q
                if let w = c["w"] as? Int, let h = c["h"] as? Int, w > 0, w <= 400, h <= 120 { place = CGPoint(x: (c["left"] as! Double) + Double(w) / 2, y: (c["top"] as! Double) + Double(h) / 2) }
                c["x"] = Int(place.x); c["y"] = Int(place.y)
                m = c; e = there
                break search
            } }
        }
        let w = Windows.at(place)
        let pid = w.map { Apps.isOwn($0.pid) ? $0.pid : (e.map(AX.pid) ?? $0.pid) } ?? e.map(AX.pid) ?? 0
        describe(&m, pid, w?.id, e.flatMap(top))
        return m
    }

    // ---------- around it ----------
    /** The words and the buttons around a control, the nearest ones: what a "Yes" there answers, and which button enter in a field would press.
     *  `near`: only the words at this place. Throws when nobody can say: "nothing there" would be a promise. */
    static func box(_ e: AXUIElement?, near: CGPoint?) throws -> Map {
        guard let e, let (c, _, _) = pick(e) else { throw Problem("macOS cannot say what stands around it, so it is not known what this would do. Look again.") }
        var texts: [String] = [], buttons: [String] = [], fields: [String] = []
        func put(_ list: inout [String], _ n: Node, _ at: Int) { let s = cut(name(n), 300); if s.count > 1 && !list.contains(s) { list.insert(s, at: min(at, list.count)) } }
        let kindOf = kind(c), holds = ["Document", "Pane", "Window", "Group", "Custom"].contains(kindOf)
        let frame = near == nil && ["Edit", "ComboBox", "CheckBox", "RadioButton", "Spinner", "Group"].contains(kindOf) ? pageAround(c.e) : -1
        var up: AXUIElement? = c.e, i = 0, looked = false
        while i < 24 + max(0, frame) {
            if i > 0 || !holds { up = up.flatMap(parent) }
            i += 1
            guard let u = up, let un = node(u), un.role != "AXApplication" else { break }
            if (holds ? i - 1 : i) <= frame { continue }
            let window = un.role == "AXWindow" || un.role == "AXSheet" || un.role == "AXWebArea"
            if !window && un.children.count < 2 && !holds { continue } // a shell around one thing
            looked = true
            let room = CGRect(x: -100_000, y: -100_000, width: 300_000, height: 300_000).intersection(un.role == "AXWebArea" ? top(u).flatMap(node)?.frame ?? un.frame : un.frame)
            let list = flat(u, cap: 1500, until: now() + 3000).filter { $0.frame.width > 0 && $0.frame.height > 0 && (room.isEmpty || room.intersects($0.frame)) }
            let here = list.firstIndex { CFEqual($0.e, c.e) } ?? -1
            let isButton = { (n: Node) in ["Button", "SplitButton"].contains(kind(n)) }, isText = { (n: Node) in kind(n) == "Text" }
            texts = []; buttons = []; fields = []
            for n in list.filter({ ["Edit", "ComboBox"].contains(kind($0)) }).prefix(6) { if let v = written(n, kind(n)), !v.isEmpty { fields.append(cut(v, 200)) } }
            // The nearest words come before a button, the small print behind it.
            var k = max(here, 0) - 1
            while k >= 0 && texts.count < 6 { if isText(list[k]) { put(&texts, list[k], 0) }; k -= 1 }
            var most = texts.count + 4; k = here + 1
            while k < list.count && texts.count < most { if isText(list[k]) { put(&texts, list[k], texts.count) }; k += 1 }
            k = here + 1
            while k < list.count && buttons.count < 12 { if isButton(list[k]) { put(&buttons, list[k], buttons.count) }; k += 1 }
            most = buttons.count + 6; k = here - 1
            while k >= 0 && buttons.count < most { if isButton(list[k]) { put(&buttons, list[k], buttons.count) }; k -= 1 }
            if here < 0 { for n in list.filter({ isText($0) && name($0).contains("?") }).prefix(8) { put(&texts, n, 0) } }
            if let q = near {
                texts = []
                for n in list where isText(n) && texts.count < 12 {
                    let dx = max(0, n.frame.minX - q.x, q.x - n.frame.maxX), dy = max(0, n.frame.minY - q.y, q.y - n.frame.maxY)
                    if dx * dx + dy * dy <= 160 * 160 { put(&texts, n, texts.count) }
                }
                if !window { continue }
            }
            if window || (!texts.isEmpty && !buttons.isEmpty) { break }
        }
        if !looked { throw Problem("macOS cannot say what stands around it, so it is not known what this would do. Look again.") }
        return ["texts": texts, "buttons": buttons, "fields": fields]
    }
    /** How far up the last page lies that is inside another one; -1: there is none. */
    private static func pageAround(_ e: AXUIElement) -> Int {
        var page = -1, inner = -1, x: AXUIElement? = e
        for i in 0..<60 {
            guard let y = x, let r = get(y, kAXRoleAttribute) as? String, r != "AXWindow" else { break }
            if r == "AXWebArea" { if page >= 0 { inner = page }; page = i }
            x = parent(y)
        }
        return inner
    }

    // ---------- all of a window ----------
    static func list(_ part: CGRect, _ find: String) throws -> Map {
        let pid = Apps.outside()
        wake(pid)
        guard let w = focusedWindow(pid) else { throw Problem("This window does not tell macOS about its controls. Go by the picture.") }
        var roots = [w]
        if let bar = element(get(AXUIElementCreateApplication(pid), kAXMenuBarAttribute)) { roots.append(contentsOf: elements(get(bar, kAXChildrenAttribute))) }
        if let m = menu(pid) { roots.insert(m, at: 0) }
        let until = now() + 8000, whole = node(w)?.frame ?? part
        var items: [Map] = [], seen: [CFHashCode: [AXUIElement]] = [:], paths = Set<String>()
        let finder = Apps.of(pid).bundle == "com.apple.finder"
        for (i, r) in roots.enumerated() {
            let inWindow = CFEqual(r, w), all = i > 0 && !inWindow ? node(r).map { [$0] } ?? [] : flat(r, cap: 4000, until: until)
            // What is scrolled away lies outside of the part that shows it.
            let views = all.filter { ["AXScrollArea", "AXWebArea"].contains($0.role) && $0.frame.width > 0 }.map(\.frame)
            for n in all where items.count < 150 {
                var k = kind(n)
                let f = n.frame, mid = CGPoint(x: f.midX, y: f.midY)
                // A file in a folder is a picture and a name, and nothing says that it can be pressed.
                let path = finder && inWindow && ["Image", "Group", "Edit", "Text", "Custom", "DataItem", "TreeItem"].contains(k) && part.contains(mid) ? file(n.e, pid) : nil
                if let path { if paths.contains(path) { continue }; k = "ListItem" }
                if !(pressable.contains(k) || k == "Document") || f.width < 3 || f.height < 3 || !part.contains(mid) || (inWindow && !whole.contains(mid)) || n.role == "AXCell" { continue }
                if inWindow && hidden(n, views, mid) { continue }
                let h = CFHash(n.e)
                if seen[h]?.contains(where: { CFEqual($0, n.e) }) == true { continue }
                seen[h, default: []].append(n.e)
                let name = path.map { ($0 as NSString).lastPathComponent } ?? clean(name(n))
                if name.isEmpty && !["Edit", "ComboBox", "RadioButton", "CheckBox"].contains(k) { continue }
                if !find.isEmpty && !alike(name, find) { continue }
                if let path { paths.insert(path) }
                var one: Map = ["name": cut(name, 90), "type": k, "x": Int(mid.x), "y": Int(mid.y), "w": Int(f.width), "h": Int(f.height), "on": n.on]
                // Whether it holds an answer: only yes or no goes out, never what stands in it.
                if k == "RadioButton" || k == "CheckBox" { if let v = n.value as? NSNumber { one["set"] = v.intValue != 0 } }
                else if (k == "Edit" || k == "ComboBox") && n.subrole != "AXSecureTextField" { if let v = n.value as? String { one["set"] = !v.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } }
                if one["set"] != nil { one["id"] = String(h) }
                // Which radio buttons belong together: "the 2nd of 4" where the page says it, else the ones it links with each other.
                if k == "RadioButton" {
                    if let at = AX.get(n.e, "AXARIAPosInSet") as? Int, let of = AX.get(n.e, "AXARIASetSize") as? Int, at > 0, of >= at { one["pos"] = at; one["size"] = of }
                    else { let same = AX.elements(AX.get(n.e, "AXLinkedUIElements")); if let at = same.firstIndex(where: { CFEqual($0, n.e) }) { one["pos"] = at + 1; one["size"] = same.count } }
                }
                items.append(one)
            }
        }
        var m: Map = ["items": items]
        describe(&m, pid, nil, w)
        return m
    }
    private static func hidden(_ n: Node, _ views: [CGRect], _ mid: CGPoint) -> Bool {
        if views.isEmpty { return false }
        var x = parent(n.e)
        for _ in 0..<30 {
            guard let y = x, let r = get(y, kAXRoleAttribute) as? String, r != "AXWindow" else { return false }
            if r == "AXScrollArea" { return !(node(y)?.frame.contains(mid) ?? true) }
            x = parent(y)
        }
        return false
    }

    /** Which program and window it is. */
    static func describe(_ m: inout Map, _ pid: pid_t, _ id: CGWindowID?, _ w: AXUIElement?) {
        let a = Apps.of(pid), w = w ?? focusedWindow(pid)
        m.removeValue(forKey: "left"); m.removeValue(forKey: "top")
        m["app"] = a.app; m["bundle"] = a.bundle; m["title"] = ""
        m["clip"] = NSPasteboard.general.changeCount
        if Apps.isOwn(pid) { m["own"] = true }
        if let w {
            m["title"] = cut(title(w), 500)
            if let f = node(w)?.frame, f.width > 0 { m["mid_x"] = Int(f.midX); m["mid_y"] = Int(f.midY) }
        }
        let n = id ?? w.map(AX.id) ?? 0
        if n != 0 { m["win"] = Int(n) }
    }
}

// ---------- moving, pressing, typing ----------
enum Keys {
    static let source: CGEventSource? = {
        let s = CGEventSource(stateID: .privateState)
        s?.userData = S.mine
        s?.localEventsSuppressionInterval = 0 // or the user's own mouse would stand still after each of these
        return s
    }()
    private static let named: [String: CGKeyCode] = ["enter": 0x24, "tab": 0x30, "space": 0x31, "backspace": 0x33, "esc": 0x35, "delete": 0x75, "insert": 0x72, "home": 0x73, "end": 0x77, "pageup": 0x74, "pagedown": 0x79,
        "left": 0x7B, "right": 0x7C, "down": 0x7D, "up": 0x7E, "f1": 0x7A, "f2": 0x78, "f3": 0x63, "f4": 0x76, "f5": 0x60, "f6": 0x61, "f7": 0x62, "f8": 0x64, "f9": 0x65, "f10": 0x6D, "f11": 0x67, "f12": 0x6F,
        "f13": 0x69, "f14": 0x6B, "f15": 0x71, "f16": 0x6A, "f17": 0x40, "f18": 0x4F, "f19": 0x50, "f20": 0x5A]
    /** "ctrl" is the key for shortcuts, which on a Mac is Command; its own Control is "macctrl" (src/dive/mac/keys.ts). */
    private static let mods: [String: (CGKeyCode, CGEventFlags)] = ["ctrl": (0x37, .maskCommand), "win": (0x37, .maskCommand), "macctrl": (0x3B, .maskControl), "alt": (0x3A, .maskAlternate), "shift": (0x38, .maskShift)]
    private static let media: [String: Int] = ["volumeup": 0, "volumedown": 1, "volumemute": 7, "playpause": 16, "nexttrack": 17, "prevtrack": 18]

    private static let specials = Set(named.filter { !["enter", "tab", "space", "backspace", "esc"].contains($0.key) }.values)

    /** Where each letter is on this keyboard. */
    @Shared static var layout: [String: (CGKeyCode, CGEventFlags)] = [:]
    /** The letters for shortcuts: on a Russian or Greek keyboard those of the Latin one that belongs to it, as macOS itself does it. */
    @Shared static var latin: [String: (CGKeyCode, CGEventFlags)] = [:]
    static func learn() {
        layout = keys(TISCopyCurrentKeyboardLayoutInputSource)
        latin = layout["c"] == nil || layout["v"] == nil ? keys(TISCopyCurrentASCIICapableKeyboardLayoutInputSource) : [:]
    }
    private static func keys(_ which: @escaping () -> Unmanaged<TISInputSource>?) -> [String: (CGKeyCode, CGEventFlags)] {
        onMain {
            var out: [String: (CGKeyCode, CGEventFlags)] = [:]
            guard let s = which()?.takeRetainedValue(), let p = TISGetInputSourceProperty(s, kTISPropertyUnicodeKeyLayoutData) else { return out }
            let data = Unmanaged<CFData>.fromOpaque(p).takeUnretainedValue() as Data
            data.withUnsafeBytes { raw in
                guard let keys = raw.bindMemory(to: UCKeyboardLayout.self).baseAddress else { return }
                for (with, flags) in [(0, CGEventFlags()), (shiftKey, .maskShift), (optionKey, .maskAlternate), (shiftKey | optionKey, [.maskShift, .maskAlternate])] as [(Int, CGEventFlags)] {
                    for code in 0..<UInt16(0x33) where ![0x24, 0x30].contains(code) {
                        var dead: UInt32 = 0, n = 0, chars = [UniChar](repeating: 0, count: 4)
                        if UCKeyTranslate(keys, code, UInt16(kUCKeyActionDown), UInt32(with >> 8) & 0xFF, UInt32(LMGetKbdType()), 0, &dead, 4, &n, &chars) != noErr || n == 0 || dead != 0 { continue }
                        let c = String(utf16CodeUnits: chars, count: n)
                        if out[c] == nil { out[c] = (code, flags) }
                    }
                }
            }
            return out
        }
    }
    private static func post(_ code: CGKeyCode, _ down: Bool, _ flags: CGEventFlags, _ text: String? = nil) {
        guard let e = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down) else { return }
        // All of them are said each time: macOS leaves the sign of the fn key on whatever is made after a "delete" or an arrow, and fn with a letter
        // is a shortcut of its own (fn+q opens a note).
        let arrow = (0x7B...0x7E).contains(code), special = specials.contains(code)
        e.flags = flags.union(.maskNonCoalesced).union(special ? .maskSecondaryFn : []).union(arrow ? .maskNumericPad : [])
        if let text { let u = Array(text.utf16); e.keyboardSetUnicodeString(stringLength: u.count, unicodeString: u) }
        e.post(tap: .cghidEventTap)
    }
    static func press(_ code: CGKeyCode, _ flags: CGEventFlags = []) { post(code, true, flags); post(code, false, flags) }
    static func write(_ c: Character) {
        let s = String(c)
        if let (code, flags) = layout[s], !flags.contains(.maskAlternate) { post(code, true, flags, s); post(code, false, flags, s) } else { post(0, true, [], s); post(0, false, [], s) }
    }
    private static func press(media key: Int) {
        for down in [true, false] {
            let data = (key << 16) | ((down ? 0xA : 0xB) << 8)
            let e = onMain { NSEvent.otherEvent(with: .systemDefined, location: .zero, modifierFlags: NSEvent.ModifierFlags(rawValue: down ? 0xA00 : 0xB00), timestamp: 0, windowNumber: 0, context: nil, subtype: 8, data1: data, data2: -1)?.cgEvent }
            e?.setIntegerValueField(.eventSourceUserData, value: S.mine)
            e?.post(tap: .cghidEventTap)
        }
    }
    /** Presses these together; `during` runs while they are down. */
    static func chord(_ names: [String], during: () throws -> Void = {}) throws {
        var down: [(CGKeyCode, CGEventFlags)] = [], flags = CGEventFlags(), plain: [CGKeyCode] = []
        var names = names
        if names.contains("printscreen") { names = ["ctrl", "shift", "3"] }
        if let m = names.last.flatMap({ media[$0] }) { press(media: m); return }
        // "y" on a Russian keyboard: there is no such key, but the letter can be written.
        if names.count == 1, names[0].count == 1, named[names[0]] == nil, layout[names[0]] == nil { write(Character(names[0])); try during(); return }
        func add(_ f: CGEventFlags) { for (_, m) in mods.sorted(by: { $0.key < $1.key }) where f.contains(m.1) && !flags.contains(m.1) { flags.insert(m.1); down.append(m) } }
        for n in names where mods[n] != nil { add(mods[n]!.1) }
        for n in names where mods[n] == nil {
            if let k = named[n] { plain.append(k) }
            else if let (k, f) = layout[n] ?? (flags.isDisjoint(with: [.maskCommand, .maskControl]) ? nil : latin[n]) { add(f); plain.append(k) }
            else { throw Problem("There is no key \"\(n)\" on this keyboard.") }
        }
        var held = CGEventFlags(), pressed: [CGKeyCode] = []
        defer {
            for k in pressed.reversed() { post(k, false, held) }
            for (k, f) in down.reversed() where held.contains(f) { held.remove(f); post(k, false, held) }
        }
        for (k, f) in down { held.insert(f); post(k, true, held); rest(12) }
        for k in plain { post(k, true, held); pressed.append(k); rest(12) }
        try during()
    }
}

enum Mouse {
    static var at: CGPoint { CGEvent(source: nil)?.location ?? .zero }
    static func post(_ type: CGEventType, _ p: CGPoint, _ button: CGMouseButton = .left, clicks: Int64 = 0, by: CGPoint? = nil) {
        guard let e = CGEvent(mouseEventSource: Keys.source, mouseType: type, mouseCursorPosition: p, mouseButton: button) else { return }
        if clicks > 0 { e.setIntegerValueField(.mouseEventClickState, value: clicks) }
        if let by { e.setIntegerValueField(.mouseEventDeltaX, value: Int64(by.x)); e.setIntegerValueField(.mouseEventDeltaY, value: Int64(by.y)) }
        e.flags = []
        e.post(tap: .cghidEventTap)
    }
    static func go(_ p: CGPoint, drag: Bool = false) { post(drag ? .leftMouseDragged : .mouseMoved, p) }
    static func check() throws {
        if S.stopped { throw Problem("The user stopped it.", "stopped") }
        if S.taken { throw Problem("The user has the mouse now.", "taken") }
        if !S.armed { throw Problem("It was not started.", "stopped") }
    }
    static func pause(_ ms: Double) throws { let until = now() + ms; while now() < until { try check(); rest(min(15, max(1, until - now()))) }; try check() }
    static func glide(_ to: CGPoint, drag: Bool = false, speed: Int = S.speed) throws {
        try check()
        let from = at, far: Double = hypot(to.x - from.x, to.y - from.y)
        let quick: Double = min(90, 20 + far * 0.05), slow: Double = 420 + far * 0.45, usual: Double = 180 + far * 0.16
        let ms: Double = speed == 2 ? quick : speed == 0 ? slow : usual, began = now()
        while far > 1 {
            let t: Double = min(1, (now() - began) / min(ms, 1400)), k: Double = t * t * (3 - 2 * t)
            try check()
            go(CGPoint(x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k), drag: drag)
            if t >= 1 { break }
            rest(8)
        }
        go(to, drag: drag)
        rest(speed == 2 ? 10 : 30)
    }
    static func allowed(_ p: CGPoint) throws {
        try check()
        if Windows.ownAt(p) { throw Problem("IMPEX's own window is in the way there.", "own") }
    }
}

enum Do {
    static func str(_ m: Map, _ k: String) -> String { m[k] as? String ?? "" }
    static func int(_ m: Map, _ k: String) -> Int { (m[k] as? NSNumber).map { Int($0.doubleValue.rounded()) } ?? 0 }
    static func flag(_ m: Map, _ k: String) -> Bool { (m[k] as? NSNumber)?.boolValue ?? false }
    static func pids(_ m: Map) -> Set<pid_t> { Set((m["own"] as? [NSNumber] ?? []).map(\.int32Value)) }

    /** From IMPEX's own box to the program the user worked in, but not while they type into the box. */
    static func leaveOwn() throws {
        let f = Apps.active()
        if f != 0 && !Apps.isOwn(f) { return }
        if Taps.going > 0 || now() - Taps.ownKeyAt < 1200 { throw Problem("The user is typing to IMPEX.", "typing") }
        if f != 0 { Taps.tookFrom = f; Taps.tookAt = now() }
        if !Apps.bring(Apps.outside()) { throw Problem("No other window is in front. Click into one first.", "own") }
        Taps.tookAt = f != 0 ? now() : -1
        for _ in 0..<20 where AX.focusedWindow(Apps.front()) == nil { rest(15) }
    }
    static func keysOutside() throws {
        try Mouse.check()
        try leaveOwn()
        if Apps.isOwn(Apps.active()) { throw Problem("IMPEX's own window is in front.", "own") }
    }
    static func windowInFront() -> CGWindowID { AX.focusedWindow(Apps.active()).map(AX.id) ?? 0 }

    /** What was judged must be what is there when the key or the button goes down. */
    static func stillThere(_ m: Map, _ look: () -> AXUIElement?, _ win: CGWindowID, _ written: Bool) throws {
        guard let was = m["was"] as? Map else { return }
        if let w = was["win"] as? NSNumber, w.uint32Value != win { throw Problem("Another window is there now.", "changed") }
        guard let type = was["type"] as? String else { return }
        let there = AX.read(look(), written: written) ?? ["name": "", "type": ""]
        var name = there["name"] as! String, before = str(was, "name")
        // "Pause 0:12" is "Pause 0:13" by now. That counts as the same only where nothing had to be asked.
        if flag(was, "loose") { name = name.replacingOccurrences(of: #"\d+"#, with: "0", options: .regularExpression); before = before.replacingOccurrences(of: #"\d+"#, with: "0", options: .regularExpression) }
        if name != before || there["type"] as! String != type { throw Problem("Something else is there now.", "changed") }
    }
    /** The first click into a program that is not in front only brings it there. */
    static func toFront(_ p: CGPoint) throws {
        guard let w = Windows.at(p), w.layer == 0, !Apps.isOwn(w.pid) else { return }
        if Apps.front() == w.pid && windowInFront() == w.id { return }
        if Apps.front() == w.pid, let f = AX.focusedWindow(w.pid), AX.window(w.pid, w.id) == nil || AX.get(f, kAXRoleAttribute) as? String == "AXSheet" { return }
        if let a = AX.window(w.pid, w.id) { AXUIElementPerformAction(a, kAXRaiseAction as CFString); AXUIElementSetAttributeValue(a, kAXMainAttribute as CFString, kCFBooleanTrue) }
        _ = Apps.bring(w.pid)
        rest(60)
        if Windows.at(p)?.id != w.id { throw Problem("Another window is there now.", "changed") }
    }

    static func type(_ m: Map) throws -> Map {
        try keysOutside()
        try stillThere(m, AX.focused, windowInFront(), true)
        let text = str(m, "text").replacingOccurrences(of: "\r\n", with: "\n"), soft = str(m, "newline") == "shift"
        var done = 0, pid = Apps.active(), win = windowInFront()
        func focus() -> AXUIElement? { AX.element(AX.get(AXUIElementCreateApplication(pid), kAXFocusedUIElementAttribute)) }
        var on = focus()
        let speed = S.speed, code = text.count <= 24 && text.filter(\.isNumber).count * 2 >= text.count, long = text.count >= 400
        func written() -> String? { on.flatMap { AX.get($0, kAXValueAttribute) as? String }.flatMap { $0.utf16.count < 5000 ? $0 : nil } }
        var before: String?, silent = 0
        for (i, c) in text.enumerated() {
            try Mouse.check()
            if code && done > 0 { // a page can go on to the next field by itself, and that one can be for a password
                try Mouse.pause(60)
                // A browser tells of the letter and of the next field at once, on a busy Mac a good while later: until the letter shows, nobody knows.
                if before != nil && silent < 3 { // a field that shows nothing, three times in a row, is not waited for any longer
                    let since = now()
                    while now() - since < 1000 && written() == before && same(focus(), on) { try Mouse.pause(20) }
                    silent = now() - since < 1000 ? 0 : silent + 1
                }
            }
            // A box that pops up in the middle would take the rest of the words for its buttons. Asking the program also waits until it follows.
            let p = Apps.active(), f = p == pid ? focus() : nil
            if p != pid || !same(f, on) {
                let now = p == 0 ? 0 : windowInFront(), panel = Apps.panels.contains(Apps.of(p).bundle) && Apps.panels.contains(Apps.of(pid).bundle)
                if (p != pid && !panel) || (now != win && !panel) {
                    throw Problem((Apps.isOwn(p) ? "The user turned to IMPEX's own box" : "Another window came in front (\(cut(AX.focusedWindow(p).map(AX.title) ?? "", 80)))") + " after \(done) characters, so the rest was not written.", done == 0 ? "changed" : "moved")
                }
                if let n = f.flatMap(AX.node), AX.secure(n) || ["Button", "SplitButton", "Hyperlink", "MenuItem", "CheckBox", "RadioButton", "TabItem"].contains(AX.kind(n)) {
                    throw Problem("Something else got the keyboard after \(done) characters, so the rest was not written. Look at the screen.", done == 0 ? "changed" : "moved")
                }
                pid = p; win = now; on = f
            }
            if code { before = written() }
            try Mouse.check() // asking the program can take a while, and the user may have begun to write
            if c == "\n" { Keys.press(0x24, soft ? .maskShift : []) } else if c == "\t" { Keys.press(0x30) } else { Keys.write(c) }
            done += String(c).utf16.count
            // Some programs lose letters that come faster than they draw.
            // About five letters a second, never two alike, a breath after a sentence (owner, 2026-12-30: "like a normal human (normal speed)").
            if S.person && !code { try Mouse.pause((S.slow ? Double.random(in: 260...600) + (c == " " && Int.random(in: 0..<6) == 0 ? Double.random(in: 500...1400) : 0) : Double.random(in: 110...240)) + (c == "\n" || ".?!,".contains(c) ? (S.slow ? 2 : 1) * Double.random(in: 180...400) : 0)) }
            else if speed == 0 { rest(30) } else if speed == 1 && !long { rest(8) } else if i % 12 == 11 { rest(10) } else { rest(1) }
        }
        return ["typed": done]
    }
    private static func same(_ a: AXUIElement?, _ b: AXUIElement?) -> Bool { a == nil && b == nil || a != nil && b != nil && CFEqual(a!, b!) }

    static func strokes(_ m: Map) throws -> Map {
        let x = int(m, "x"), y = int(m, "y"), win = (m["win"] as? NSNumber)?.uint32Value ?? 0
        var n = 0, root: CGWindowID = 0
        for one in m["strokes"] as? [[NSNumber]] ?? [] where one.count >= 2 {
            try Mouse.check()
            func p(_ i: Int) -> CGPoint { CGPoint(x: Double(x) + one[i].doubleValue, y: Double(y) + one[i + 1].doubleValue) }
            let there = Windows.at(p(0))?.id ?? 0
            if n == 0 { root = there; try toFront(p(0)) }
            if there != root || (win != 0 && there != win) { throw Problem("Another window is in the way of the drawing.") }
            Mouse.go(p(0))
            if n == 0 { try Mouse.pause(80); try Mouse.allowed(p(0)) }
            rest(1)
            var last = p(0)
            Mouse.post(.leftMouseDown, last, clicks: 1)
            defer { Mouse.post(.leftMouseUp, last, clicks: 1) }
            rest(1)
            for i in stride(from: 2, to: one.count - 1, by: 2) {
                try Mouse.check()
                last = p(i)
                Mouse.go(last, drag: true)
                // Of the moves within one picture of the screen a program on a Mac sees only the last: each corner waits for the next one.
                rest(i + 3 < one.count ? 18 : S.speed == 0 ? 8 : 1.5)
            }
            n += 1
        }
        return ["drawn": n]
    }

    // ---------- pictures as grey values: they stay in IMPEX ----------
    static func grey(_ from: CGImage, _ cols: Int, _ rows: Int) throws -> String {
        let cols = max(1, min(1600, cols)), rows = max(1, min(1600, rows))
        var px = [UInt8](repeating: 255, count: cols * rows * 4)
        guard let to = CGContext(data: &px, width: cols, height: rows, bitsPerComponent: 8, bytesPerRow: cols * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { throw Problem("That picture cannot be used.") }
        to.setFillColor(CGColor(gray: 1, alpha: 1)); to.fill(CGRect(x: 0, y: 0, width: cols, height: rows))
        to.interpolationQuality = .high
        to.draw(from, in: CGRect(x: 0, y: 0, width: cols, height: rows))
        var out = Data(count: cols * rows)
        for i in 0..<(cols * rows) {
            let r = Int(px[i * 4]), g = Int(px[i * 4 + 1]), b = Int(px[i * 4 + 2]) // in steps, or the compiler gives up
            let sum: Int = r * 77 + g * 150 + b * 29
            out[i] = UInt8(sum >> 8)
        }
        return out.base64EncodedString()
    }
    static func shot(_ r: CGRect) throws -> CGImage {
        if r.width < 1 || r.height < 1 || r.width > 20000 || r.height > 20000 { throw Problem("There is no such place.") }
        if !Access.screen { throw Problem("macOS does not let IMPEX see the screen yet: System Settings, Privacy & Security, Screen Recording.") }
        guard #available(macOS 14.0, *) else {
            guard let i = CGWindowListCreateImage(r, .optionOnScreenOnly, kCGNullWindowID, .bestResolution) else { throw Problem("macOS gave no picture of the screen.") }
            return i
        }
        final class Got: @unchecked Sendable { var image: CGImage?, why = "macOS gave no picture of the screen." }
        let got = Got(), ready = DispatchSemaphore(value: 0), own = S.own
        Task.detached {
            defer { ready.signal() }
            do {
                let all = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                guard let d = all.displays.first(where: { $0.frame.contains(CGPoint(x: r.midX, y: r.midY)) }) else { return }
                let filter = SCContentFilter(display: d, excludingApplications: all.applications.filter { own.contains($0.processID) }, exceptingWindows: [])
                let how = SCStreamConfiguration(), scale = Double(filter.pointPixelScale)
                how.sourceRect = r.offsetBy(dx: -d.frame.minX, dy: -d.frame.minY)
                how.width = Int(r.width * scale); how.height = Int(r.height * scale)
                how.showsCursor = false
                got.image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: how)
            } catch { got.why = error.localizedDescription }
        }
        if ready.wait(timeout: .now() + 8) == .timedOut { throw Problem("macOS gave no picture of the screen in time.") }
        guard let i = got.image else { throw Problem(got.why) }
        return i
    }
    /** A picture file, cut to the shape that is asked for. Its lowest strip, where the service writes its name, is left out. */
    static func decode(_ file: Data, _ cols: Int, _ rows: Int) throws -> String {
        guard cols > 0, rows > 0, let s = CGImageSourceCreateWithData(file as CFData, nil), let p = CGImageSourceCreateImageAtIndex(s, 0, nil), p.width >= 16, p.height >= 16, p.width * p.height <= 16_000_000 else { throw Problem("That picture cannot be used.") }
        let high = Double(p.height) * 0.955, shape = min(Double(p.width) / Double(cols), high / Double(rows))
        let w = max(1, (Double(cols) * shape).rounded(.down)), h = max(1, (Double(rows) * shape).rounded(.down))
        guard let part = p.cropping(to: CGRect(x: ((Double(p.width) - w) / 2).rounded(.down), y: ((high - h) / 2).rounded(.down), width: w, height: h)) else { throw Problem("That picture cannot be used.") }
        return try grey(part, cols, rows)
    }

    // ---------- opening ----------
    /** What people call Windows' own programs, and what does the same here. */
    private static let alsoCalled = ["explorer": "finder", "file explorer": "finder", "windows explorer": "finder", "notepad": "textedit", "wordpad": "textedit", "edge": "microsoft edge", "word": "microsoft word", "excel": "microsoft excel", "powerpoint": "microsoft powerpoint", "outlook": "microsoft outlook", "teams": "microsoft teams", "vs code": "visual studio code", "vscode": "visual studio code", "settings": "system settings", "system preferences": "system settings", "control panel": "system settings", "task manager": "activity monitor", "chrome": "google chrome", "photos app": "photos", "store": "app store", "terminal app": "terminal"]
    private static func installed() -> [(String, URL)] {
        let places = ["/Applications", "/System/Applications", "/System/Applications/Utilities", "/Applications/Utilities", NSHomeDirectory() + "/Applications", "/System/Library/CoreServices/Applications", "/System/Volumes/Preboot/Cryptexes/App/System/Applications"]
        var out: [(String, URL)] = [("Finder", URL(fileURLWithPath: "/System/Library/CoreServices/Finder.app"))]
        for p in places { for f in (try? FileManager.default.contentsOfDirectory(atPath: p)) ?? [] {
            let u = URL(fileURLWithPath: p).appendingPathComponent(f)
            if f.hasSuffix(".app") { out.append((String(f.dropLast(4)), u)) }
            else if !f.contains("."), p.hasSuffix("Applications") { for g in (try? FileManager.default.contentsOfDirectory(atPath: u.path)) ?? [] where g.hasSuffix(".app") { out.append((String(g.dropLast(4)), u.appendingPathComponent(g))) } }
        } }
        // Each also by the name it has in the user's language.
        return out + out.compactMap { n, u in let s = FileManager.default.displayName(atPath: u.path).replacingOccurrences(of: ".app", with: ""); return s == n ? nil : (s, u) }
    }
    static func open(_ what: String) throws -> Map {
        try Mouse.check()
        let what = clean(what), before = (Apps.active(), windowInFront())
        let done = DispatchSemaphore(value: 0)
        var opened = what, why: String?, app: NSRunningApplication?
        let how = NSWorkspace.OpenConfiguration()
        let ended: (NSRunningApplication?, Error?) -> Void = { a, e in app = a; why = e?.localizedDescription; done.signal() }
        if what.range(of: "^https?://", options: [.regularExpression, .caseInsensitive]) != nil {
            guard let u = URL(string: what) ?? what.addingPercentEncoding(withAllowedCharacters: .urlFragmentAllowed).flatMap(URL.init(string:)) else { throw Problem("That is no address.") }
            NSWorkspace.shared.open(u, configuration: how, completionHandler: ended)
        } else {
            let low = what.lowercased().replacingOccurrences(of: ".app", with: ""), w = alsoCalled[low] ?? low, all = installed()
            func first(_ ok: (String) -> Bool) -> (String, URL)? { all.filter { ok($0.0.lowercased()) }.min { $0.0.count < $1.0.count } }
            guard let best = first({ $0 == low }) ?? first({ $0 == w }) ?? first({ $0.hasPrefix(w) }) ?? first({ $0.contains(w) }) ?? (w.count > 3 ? first({ w.contains($0) && $0.count > 3 }) : nil) else { throw Problem("No app called \"\(cut(what, 80))\" is installed.") }
            opened = best.0
            // One that is only just starting cannot be asked to come to the front: macOS then says that it is not open anymore.
            if let id = Bundle(url: best.1)?.bundleIdentifier {
                for _ in 0..<150 where NSRunningApplication.runningApplications(withBundleIdentifier: id).contains(where: { !$0.isFinishedLaunching && !$0.isTerminated }) { try Mouse.pause(100) }
            }
            NSWorkspace.shared.openApplication(at: best.1, configuration: how, completionHandler: ended)
        }
        if done.wait(timeout: .now() + 20) == .success, let why { throw Problem("It could not be opened: \(why)") }
        // Until its window is there, at most a few seconds; an app that was open already comes to the front.
        // macOS 26 leaves the window in front that was there, so it is brought.
        let pid = app?.processIdentifier ?? 0
        for i in 0..<50 {
            try Mouse.pause(100)
            var p = Apps.active()
            if pid != 0 && p != pid && i % 5 == 4 && Windows.all().contains(where: { $0.pid == pid && $0.layer == 0 && $0.frame.height > 40 }) && Apps.bring(pid) { p = pid }
            if pid != 0 && p != pid && i < 30 { continue }
            if p != 0 && !Apps.isOwn(p) && ((p, windowInFront()) != before || i > 10), let w = AX.focusedWindow(p), !AX.title(w).isEmpty { break }
        }
        try Mouse.pause(300)
        return ["opened": opened]
    }

    // ---------- the requests ----------
    static func one(_ m: Map) throws -> Map {
        let op = str(m, "op"), x = int(m, "x"), y = int(m, "y"), p = CGPoint(x: x, y: y)
        if op == "see" { return try Secrets.see((m["since"] as? NSNumber)?.doubleValue ?? 0) }
        if S.eyesOnly { throw Problem("Computer control is off: this only looks for passwords on the screen.") }
        if op == "picture" { guard let d = Data(base64Encoded: str(m, "data")) else { throw Problem("That picture cannot be used.") }; return ["grey": try decode(d, int(m, "cols"), int(m, "rows"))] }
        if op == "arm" {
            S.own = pids(m)
            S.speed = str(m, "speed") == "deliberate" ? 0 : str(m, "speed") == "fast" ? 2 : 1
            S.slow = str(m, "typing") == "slow"
            S.person = S.slow || str(m, "typing") == "person"
            S.taken = false; S.stopped = false; S.armed = true
            Keys.learn()
            for _ in 0..<40 where Access.control && !S.tapped { rest(50) }
            return [:]
        }
        try Access.need()
        switch op {
        case "front": var a: Map = [:]; AX.describe(&a, Apps.outside(), nil, nil); return a
        case "focus":
            if Apps.isOwn(Apps.active()) { try Mouse.check(); try leaveOwn() }
            var a = AX.read(AX.focused(), written: true) ?? [:]
            if NSPasteboard.general.canReadObject(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) { a["copied"] = "files" }
            if let b = AX.pressedByEnter(Apps.active()) { a["press"] = b; if a["type"] == nil { a["type"] = "Window"; a["name"] = "" } }
            AX.describe(&a, Apps.active(), nil, nil)
            return a
        case "at": return AX.at(x, y, str(m, "near"))
        case "box": return try AX.box(flag(m, "focus") ? AX.focused() : AX.under(p), near: flag(m, "close") ? p : nil)
        case "options": return ["options": [String]()]
        case "files": return ["files": AX.files[str(m, "name")].map { [["path": $0]] } ?? []]
        case "controls": return try AX.list(CGRect(x: x, y: y, width: int(m, "w"), height: int(m, "h")), str(m, "find"))
        case "move": try Mouse.glide(p)
        case "click":
            let right = str(m, "button") == "right"
            try Mouse.glide(p)
            try stillThere(m, { AX.under(p) }, Windows.at(p)?.id ?? 0, false)
            try Mouse.allowed(p)
            try toFront(p)
            for i in 0..<max(1, min(3, int(m, "count"))) {
                try Mouse.allowed(p)
                Mouse.post(right ? .rightMouseDown : .leftMouseDown, p, right ? .right : .left, clicks: Int64(i + 1))
                rest(28)
                Mouse.post(right ? .rightMouseUp : .leftMouseUp, p, right ? .right : .left, clicks: Int64(i + 1))
                rest(45)
            }
        case "drag":
            let to = CGPoint(x: int(m, "to_x"), y: int(m, "to_y"))
            try Mouse.glide(p)
            try stillThere(m, { AX.under(p) }, Windows.at(p)?.id ?? 0, false)
            try Mouse.allowed(p)
            try toFront(p)
            Mouse.post(.leftMouseDown, p, clicks: 1)
            defer { Mouse.post(.leftMouseUp, Mouse.at, clicks: 1) }
            try Mouse.pause(120)
            try Mouse.glide(to, drag: true, speed: min(1, S.speed))
            try Mouse.pause(100)
        case "strokes": return try strokes(m)
        case "grey": return ["grey": try grey(try shot(CGRect(x: x, y: y, width: int(m, "w"), height: int(m, "h"))), int(m, "cols"), int(m, "rows"))]
        case "scroll":
            if !flag(m, "here") { try Mouse.glide(p) }
            let n = int(m, "notches")
            for _ in 0..<min(100, abs(n)) {
                try Mouse.check()
                CGEvent(scrollWheelEvent2Source: Keys.source, units: .line, wheelCount: 1, wheel1: n > 0 ? -3 : 3, wheel2: 0, wheel3: 0)?.post(tap: .cghidEventTap)
                rest(S.speed == 2 ? 12 : 35)
            }
        case "type": return try type(m)
        case "keys":
            try keysOutside()
            Keys.learn() // the user can have gone to another keyboard
            try stillThere(m, AX.focused, windowInFront(), true)
            for c in m["chords"] as? [[String]] ?? [] { try Mouse.check(); try Keys.chord(c); rest(S.speed == 0 ? 160 : 60) }
        case "hold":
            try keysOutside()
            try stillThere(m, AX.focused, windowInFront(), true)
            let pid = Apps.active(), until = now() + Double(min(60_000, int(m, "ms")))
            // Another program that comes up must not get the key.
            try Keys.chord(m["chord"] as? [String] ?? []) { while now() < until && Apps.active() == pid { try Mouse.pause(max(1, min(30, until - now()))) } }
        case "turn":
            try keysOutside()
            let dx = int(m, "dx"), dy = int(m, "dy"), parts = max(1, min(60, (abs(dx) + abs(dy)) / 25))
            var done = (0, 0), held = false
            for i in 1...parts {
                try Mouse.check()
                let next = (dx * i / parts, dy * i / parts), by = CGPoint(x: next.0 - done.0, y: next.1 - done.1), from = Mouse.at
                Mouse.post(.mouseMoved, CGPoint(x: from.x + by.x, y: from.y + by.y), by: by)
                done = next
                rest(8)
                // On a slow Mac this part has not arrived yet, and the next one would start from the old place. A game that holds the mouse never moves it.
                let late = now() + 50
                while i < parts, (by.x != 0 || by.y != 0), Mouse.at == from, now() < late, !held { rest(4) }
                if i < parts, by.x != 0 || by.y != 0, Mouse.at == from { held = true }
            }
        case "cursor": let c = Mouse.at; return ["x": Int(c.x), "y": Int(c.y)]
        case "open": return try open(str(m, "what"))
        default: throw Problem("Unknown request.")
        }
        return [:]
    }
    static func answer(_ m: Map) {
        autoreleasepool {
            var r: Map
            do { r = try one(m); r["ok"] = true } catch let e as Problem { r = ["ok": false, "error": e.message, "code": e.code] } catch { r = ["ok": false, "error": error.localizedDescription, "code": "failed"] }
            r["id"] = int(m, "id")
            Out.say(r)
        }
    }
}

enum Hands {
    static func run() {
        signal(SIGPIPE, SIG_IGN)
        setpriority(PRIO_PROCESS, 0, -5)
        _ = onMain { NSApplication.shared.setActivationPolicy(.prohibited) }
        AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 2.5)
        let work = DispatchQueue(label: "work"), look = DispatchQueue(label: "look")
        Out.say(["ev": "ready"])
        Thread { Access.watch() }.start()
        if !S.eyesOnly { Thread { Taps.pulse() }.start() }
        Thread {
            while let line = readLine(strippingNewline: true) {
                guard let d = line.data(using: .utf8), let m = (try? JSONSerialization.jsonObject(with: d)) as? Map else { continue }
                switch Do.str(m, "op") {
                case "stop": S.stopped = true
                case "watch": S.watching = Do.flag(m, "on"); Taps.elsewhere = false
                case "guard": S.own = S.own.union(Do.pids(m)); try? Secrets.guardWith(Do.str(m, "apps"), Do.str(m, "titles"))
                case "see": look.async { Do.answer(m) }
                default: work.async { Do.answer(m) }
                }
            }
            exit(0) // it ends with its input
        }.start()
        CFRunLoopRun()
    }
}
Hands.run()
