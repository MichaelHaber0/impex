#!/usr/bin/env python3
# The hands and eyes of IMPEX Dive on Linux (ADR-0501): the counterpart of windows/Hands.cs and mac/Hands.swift, with the same JSON lines
# (src/dive/hands.ts). It moves the mouse and types through X11's own test extension, reads the controls through the desktop's screen-reader
# interface (AT-SPI), notices at once when the user takes over or presses Esc twice, and looks whether a window with passwords can be seen.
# What it finds is said in the words of Windows' reader (Button, Edit, ListItem ...), so that the rules in policy.ts are one set for all three.
#
# Only Python's own library and the libraries every X11 desktop has (libX11, libXtst, libXi, libatspi): nothing is installed or compiled.
# It needs an X11 session. On Wayland a program reaches the mouse and keyboard only through the desktop's own permission (the RemoteDesktop portal), which this helper does not speak: IMPEX does not start it there.
import base64, collections, ctypes, json, math, os, re, subprocess, sys, threading, time
from ctypes import POINTER, Structure, byref, c_char_p, c_double, c_int, c_long, c_ubyte, c_uint, c_ulong, c_void_p, cast, string_at


class Problem(Exception):
    def __init__(self, message, code="failed"):
        super().__init__(message)
        self.message, self.code = message, code


def now(): return time.monotonic() * 1000.0
def rest(ms): time.sleep(max(0.0, ms) / 1000.0)
def clean(s): return " ".join((s or "").replace("\ufffc", " ").replace("\u200e", " ").split())
def cut(s, n): return s[:n] if len(s) > n else s


_out = threading.Lock()
def say(m):
    line = json.dumps(m, ensure_ascii=False, separators=(",", ":")) + "\n"
    with _out:
        try: sys.stdout.buffer.write(line.encode("utf-8", "replace")); sys.stdout.buffer.flush()
        except Exception: os._exit(0)  # nobody listens any more


class S:  # what everybody here knows
    armed = stopped = taken = False
    watching = True
    speed = 1  # 0 deliberate, 1 balanced, 2 fast
    own = set()
    last_outside = 0
    last_user = 0.0
    hooked = False
    mine = collections.deque()  # what this helper has just sent through the test extension: [kind, detail, when]
    down = set()  # the keys it holds
    mine_lock = threading.Lock()
    own_key_at = -100000.0
    elsewhere = False
    clip = 1
    eyes_only = "--eyes" in sys.argv


def sent(kind, detail=0):
    """Before each mouse move, button and key this helper sends. Other programs send through the same extension (a remote desktop for
    its user, xdotool): what is heard and is not in this list is the user's."""
    with S.mine_lock:
        t = now()
        while S.mine and t - S.mine[0][2] > 400: S.mine.popleft()
        S.mine.append([kind, detail, t])
        if kind == 13: S.down.add(detail)
        elif kind == 14: S.down.discard(detail)

def is_mine(kind, detail):
    with S.mine_lock:
        t = now()
        for i, m in enumerate(S.mine):
            if m[0] == kind and (kind == 17 or m[1] == detail) and t - m[2] <= 400: del S.mine[i]; return True
        return kind in (13, 14) and detail in S.down  # a key held down repeats by itself


# ---------- X11 ----------
def lib(name):
    try: return ctypes.CDLL(name)
    except OSError: return None

X, XT, XI, XE, XF = lib("libX11.so.6"), lib("libXtst.so.6"), lib("libXi.so.6"), lib("libXext.so.6"), lib("libXfixes.so.3")
if not X: say({"ev": "gone", "why": "no X11"}); sys.exit(3)
D, W, UL = c_void_p, c_ulong, c_ulong

class Attrs(Structure):
    _fields_ = [("x", c_int), ("y", c_int), ("width", c_int), ("height", c_int), ("border", c_int), ("depth", c_int), ("visual", c_void_p), ("root", W), ("cls", c_int),
                ("bit_gravity", c_int), ("win_gravity", c_int), ("backing_store", c_int), ("backing_planes", UL), ("backing_pixel", UL), ("save_under", c_int), ("colormap", UL),
                ("map_installed", c_int), ("map_state", c_int), ("all_masks", c_long), ("your_mask", c_long), ("no_propagate", c_long), ("override", c_int), ("screen", c_void_p)]

class Image(Structure):
    _fields_ = [("width", c_int), ("height", c_int), ("xoffset", c_int), ("format", c_int), ("data", c_void_p), ("byte_order", c_int), ("bitmap_unit", c_int), ("bitmap_bit_order", c_int),
                ("bitmap_pad", c_int), ("depth", c_int), ("bytes_per_line", c_int), ("bits_per_pixel", c_int), ("red", UL), ("green", UL), ("blue", UL), ("obdata", c_void_p),
                ("create", c_void_p), ("destroy", ctypes.CFUNCTYPE(c_int, c_void_p)), ("get", c_void_p), ("put", c_void_p), ("sub", c_void_p), ("add", c_void_p)]

class Message(Structure):  # XClientMessageEvent, as long as any XEvent
    _fields_ = [("type", c_int), ("serial", UL), ("send_event", c_int), ("display", D), ("window", W), ("message_type", UL), ("format", c_int), ("l", c_long * 5), ("pad", c_long * 12)]

class Cookie(Structure):  # XGenericEventCookie
    _fields_ = [("type", c_int), ("serial", UL), ("send_event", c_int), ("display", D), ("extension", c_int), ("evtype", c_int), ("cookie", c_uint), ("data", c_void_p), ("pad", c_long * 18)]

class Raw(Structure):  # XIRawEvent
    _fields_ = [("type", c_int), ("serial", UL), ("send_event", c_int), ("display", D), ("extension", c_int), ("evtype", c_int), ("time", UL), ("deviceid", c_int), ("sourceid", c_int), ("detail", c_int), ("flags", c_int)]

class Mask(Structure):
    _fields_ = [("deviceid", c_int), ("mask_len", c_int), ("mask", POINTER(c_ubyte))]

class Device(Structure):
    _fields_ = [("deviceid", c_int), ("name", c_char_p), ("use", c_int), ("attachment", c_int), ("enabled", c_int), ("num_classes", c_int), ("classes", c_void_p)]

def sig(l, name, res, *args):
    if l is None: return
    f = getattr(l, name); f.restype = res; f.argtypes = list(args)

for name, res, args in [
    ("XOpenDisplay", D, [c_char_p]), ("XDefaultRootWindow", W, [D]), ("XInternAtom", UL, [D, c_char_p, c_int]), ("XFree", c_int, [c_void_p]), ("XFlush", c_int, [D]), ("XSync", c_int, [D, c_int]),
    ("XGetWindowProperty", c_int, [D, W, UL, c_long, c_long, c_int, UL, POINTER(UL), POINTER(c_int), POINTER(UL), POINTER(UL), POINTER(c_void_p)]),
    ("XQueryTree", c_int, [D, W, POINTER(W), POINTER(W), POINTER(c_void_p), POINTER(c_uint)]), ("XGetWindowAttributes", c_int, [D, W, POINTER(Attrs)]),
    ("XTranslateCoordinates", c_int, [D, W, W, c_int, c_int, POINTER(c_int), POINTER(c_int), POINTER(W)]),
    ("XQueryPointer", c_int, [D, W, POINTER(W), POINTER(W), POINTER(c_int), POINTER(c_int), POINTER(c_int), POINTER(c_int), POINTER(c_uint)]),
    ("XSendEvent", c_int, [D, W, c_int, c_long, c_void_p]), ("XNextEvent", c_int, [D, c_void_p]), ("XGetEventData", c_int, [D, c_void_p]), ("XFreeEventData", None, [D, c_void_p]),
    ("XKeysymToKeycode", c_ubyte, [D, UL]), ("XDisplayKeycodes", c_int, [D, POINTER(c_int), POINTER(c_int)]), ("XGetKeyboardMapping", c_void_p, [D, c_ubyte, c_int, POINTER(c_int)]),
    ("XChangeKeyboardMapping", c_int, [D, c_int, c_int, POINTER(UL), c_int]), ("XGetImage", POINTER(Image), [D, W, c_int, c_int, c_uint, c_uint, UL, c_int]),
    ("XQueryExtension", c_int, [D, c_char_p, POINTER(c_int), POINTER(c_int), POINTER(c_int)]), ("XkbGetState", c_int, [D, c_uint, c_void_p]), ("XSetErrorHandler", c_void_p, [c_void_p]), ("XInitThreads", c_int, []),
]: sig(X, name, res, *args)
for name, args in [("XTestFakeMotionEvent", [D, c_int, c_int, c_int, UL]), ("XTestFakeRelativeMotionEvent", [D, c_int, c_int, UL]), ("XTestFakeButtonEvent", [D, c_uint, c_int, UL]), ("XTestFakeKeyEvent", [D, c_uint, c_int, UL])]: sig(XT, name, c_int, *args)
sig(XI, "XIQueryVersion", c_int, D, POINTER(c_int), POINTER(c_int)); sig(XI, "XISelectEvents", c_int, D, W, POINTER(Mask), c_int)
sig(XI, "XIQueryDevice", POINTER(Device), D, c_int, POINTER(c_int)); sig(XI, "XIFreeDeviceInfo", None, c_void_p)
sig(XE, "XShapeGetRectangles", c_void_p, D, W, c_int, POINTER(c_int), POINTER(c_int)); sig(XE, "XShapeQueryExtension", c_int, D, POINTER(c_int), POINTER(c_int))
sig(XF, "XFixesQueryExtension", c_int, D, POINTER(c_int), POINTER(c_int)); sig(XF, "XFixesSelectSelectionInput", None, D, W, UL, UL)

X.XInitThreads()
_quiet = ctypes.CFUNCTYPE(c_int, c_void_p, c_void_p)(lambda d, e: 0)  # a window that went away in between is no reason to end
X.XSetErrorHandler(_quiet)

def connect():
    d = X.XOpenDisplay(None)
    if not d: raise Problem("This desktop has no X11 screen for IMPEX to work on.")
    return D(d)

_atoms = {}
def atom(d, name):
    if name not in _atoms: _atoms[name] = X.XInternAtom(d, name.encode(), 0)
    return _atoms[name]

def prop(d, w, name, most=2048):
    kind, fmt, n, left, data = UL(), c_int(), UL(), UL(), c_void_p()
    if X.XGetWindowProperty(d, w, atom(d, name), 0, most, 0, 0, byref(kind), byref(fmt), byref(n), byref(left), byref(data)) != 0 or not data.value: return None
    try:
        if fmt.value == 32: return list((c_ulong * n.value).from_address(data.value))
        if fmt.value == 8: return string_at(data.value, n.value)
        return None
    finally: X.XFree(data)

def children(d, w):
    root, parent, kids, n = W(), W(), c_void_p(), c_uint()
    if not X.XQueryTree(d, w, byref(root), byref(parent), byref(kids), byref(n)) or not kids.value: return []
    try: return list((c_ulong * n.value).from_address(kids.value))
    finally: X.XFree(kids)

def attrs(d, w):
    a = Attrs()
    return a if X.XGetWindowAttributes(d, w, byref(a)) else None


class Win:
    __slots__ = ("id", "top", "pid", "frame", "title", "cls", "override")
    def __init__(self, id, top, pid, frame, title, cls, override): self.id, self.top, self.pid, self.frame, self.title, self.cls, self.override = id, top, pid, frame, title, cls, override

def inside(f, x, y): return f[0] <= x < f[0] + f[2] and f[1] <= y < f[1] + f[3]

class Windows:
    _client = {}  # the window of the program inside the frame the window manager put around it
    @staticmethod
    def client(d, top):
        known = Windows._client.get(top)
        if known and now() - known[1] < 2000: return known[0]
        found, level = top, [top]
        if prop(d, top, "WM_STATE", 2) is None and prop(d, top, "_NET_WM_PID", 2) is None:
            for _ in range(3):
                level = [k for w in level for k in children(d, w)][:60]
                hit = next((k for k in level if prop(d, k, "WM_STATE", 2) is not None), 0)
                if hit: found = hit; break
        Windows._client[top] = (found, now())
        if len(Windows._client) > 600: Windows._client.clear()
        return found
    @staticmethod
    def describe(d, id, top=0, frame=None, override=False):
        if frame is None:
            a = attrs(d, id)
            if not a: return None
            x, y, kid = c_int(), c_int(), W()
            X.XTranslateCoordinates(d, id, X.XDefaultRootWindow(d), 0, 0, byref(x), byref(y), byref(kid))
            frame, override = (x.value, y.value, a.width, a.height), bool(a.override)
        pid = prop(d, id, "_NET_WM_PID", 2)
        name = prop(d, id, "_NET_WM_NAME") or prop(d, id, "WM_NAME") or b""
        cls = (prop(d, id, "WM_CLASS") or b"").split(b"\0")
        return Win(id, top or id, pid[0] if pid else 0, frame, clean(name.decode("utf-8", "replace")) if isinstance(name, bytes) else "", (cls[1] if len(cls) > 1 else cls[0]).decode("utf-8", "replace").lower(), override)
    @staticmethod
    def all(d):
        """Every window that is shown, from the front to the back."""
        out = []
        for top in reversed(children(d, X.XDefaultRootWindow(d))):
            a = attrs(d, top)
            if not a or a.map_state != 2 or a.cls == 2 or a.width < 2 or a.height < 2: continue
            w = Windows.describe(d, Windows.client(d, top), top, (a.x, a.y, a.width, a.height), bool(a.override))
            if w: out.append(w)
        return out
    @staticmethod
    def through(d, w):
        """A window through which one clicks, like IMPEX's glass pane over the whole screen."""
        if not XE: return False
        n, order = c_int(-1), c_int()
        r = XE.XShapeGetRectangles(d, w.top, 2, byref(n), byref(order))
        if r: X.XFree(r)
        if n.value != 0 and w.id != w.top:
            n = c_int(-1); r = XE.XShapeGetRectangles(d, w.id, 2, byref(n), byref(order))
            if r: X.XFree(r)
        return n.value == 0
    @staticmethod
    def at(d, x, y):
        for w in Windows.all(d):
            if inside(w.frame, x, y) and not Windows.through(d, w): return w
        return None
    @staticmethod
    def own_at(d, x, y):
        w = Windows.at(d, x, y)
        return bool(w and w.pid in S.own)
    @staticmethod
    def active(d):
        a = prop(d, X.XDefaultRootWindow(d), "_NET_ACTIVE_WINDOW", 2)
        return Windows.describe(d, a[0]) if a and a[0] else None
    @staticmethod
    def outside(d):
        """The window the user works in: the one in front, or the last one before IMPEX."""
        a = Windows.active(d)
        if a and a.pid not in S.own: S.last_outside = a.id; return a
        last = Windows.describe(d, S.last_outside) if S.last_outside else None
        if last and attrs(d, last.id) and attrs(d, last.id).map_state == 2: return last
        return next((w for w in Windows.all(d) if not w.override and w.pid not in S.own and w.frame[2] > 80 and w.title), None)
    @staticmethod
    def bring(d, w):
        if not w: return False
        root = X.XDefaultRootWindow(d)
        for i in range(60):
            a = prop(d, root, "_NET_ACTIVE_WINDOW", 2)
            if a and a[0] == w.id: return True
            if i % 20 == 0:
                m = Message(); m.type = 33; m.send_event = 1; m.window = w.id; m.message_type = atom(d, "_NET_ACTIVE_WINDOW"); m.format = 32; m.l[0] = 2
                X.XSendEvent(d, root, 0, (1 << 20) | (1 << 19), byref(m)); X.XFlush(d)
            rest(15)
        return False


_names = {}
def app_of(pid):
    """The program's file name in small letters."""
    if not pid: return ""
    if pid in _names: return _names[pid]
    name = ""
    try: name = os.path.basename(os.readlink("/proc/%d/exe" % pid)).replace(" (deleted)", "").lower()
    except OSError: pass
    if re.match(r"^(?:python[\d.]*|node|electron|java|ruby|perl|mono|wine\S*|bwrap)$", name):  # the program is what it runs
        try:
            for a in open("/proc/%d/cmdline" % pid, "rb").read().split(b"\0")[1:4]:
                a = a.decode("utf-8", "replace")
                if a and not a.startswith("-"): name = os.path.basename(a).lower(); break
        except OSError: pass
    name = re.sub(r"\.(?:bin|py|sh|js)$|-bin$", "", name)
    if len(_names) > 400: _names.clear()
    if name: _names[pid] = name
    return name


# ---------- the user's own mouse and keys ----------
class Taps:
    esc_at = 0.0
    move_from, moved, have_moved = 0.0, (0, 0), False

    @staticmethod
    def took():
        S.last_user = now()
        if not S.armed or S.stopped or not S.watching or S.taken: return
        say({"ev": "taken"})  # said first, so it is read before the step that fails because of it
        S.taken = True

    @staticmethod
    def is_elsewhere():
        if S.armed and not S.stopped and not S.watching and not S.elsewhere: S.elsewhere = True; say({"ev": "elsewhere"})

    @staticmethod
    def pointer(d):
        root, kid, x, y, wx, wy, mask = W(), W(), c_int(), c_int(), c_int(), c_int(), c_uint()
        X.XQueryPointer(d, X.XDefaultRootWindow(d), byref(root), byref(kid), byref(x), byref(y), byref(wx), byref(wy), byref(mask))
        return x.value, y.value, mask.value

    @staticmethod
    def run():
        """Hears every mouse and key of the whole desktop, also what goes to other programs. Events are only heard, never held back."""
        try:
            d = connect(); root = X.XDefaultRootWindow(d)
            op, ev, err, major, minor = c_int(), c_int(), c_int(), c_int(2), c_int(1)
            if not XI or not X.XQueryExtension(d, b"XInputExtension", byref(op), byref(ev), byref(err)) or XI.XIQueryVersion(d, byref(major), byref(minor)) != 0: raise Problem("no XInput 2")
            n = c_int(); devices = XI.XIQueryDevice(d, 0, byref(n))
            tests = {devices[i].deviceid for i in range(n.value) if b"XTEST" in (devices[i].name or b"")}
            XI.XIFreeDeviceInfo(devices)
            bits = (c_ubyte * 4)()
            for kind in (13, 14, 15, 16, 17): bits[kind >> 3] |= 1 << (kind & 7)  # raw keys, buttons and moves
            mask = Mask(1, 4, cast(bits, POINTER(c_ubyte)))  # of all master devices
            XI.XISelectEvents(d, root, byref(mask), 1)
            base = c_int()
            if XF and XF.XFixesQueryExtension(d, byref(base), byref(err)): XF.XFixesSelectSelectionInput(d, root, atom(d, "CLIPBOARD"), 7)
            X.XSync(d, 0)
            esc = X.XKeysymToKeycode(d, 0xFF1B)
        except Exception:
            say({"ev": "nohook"}); return
        S.hooked = True
        e = Cookie()
        while True:
            X.XNextEvent(d, byref(e))
            if e.type == base.value and base.value: S.clip += 1; continue
            if e.type != 35 or e.extension != op.value or not X.XGetEventData(d, byref(e)): continue
            try:
                r = Raw.from_address(e.data)
                kind, source, detail, flags = e.evtype, r.sourceid, r.detail, r.flags
            finally: X.XFreeEventData(d, byref(e))
            if (source in tests and is_mine(kind, detail)) or not S.armed: continue
            try: Taps.on(d, kind, detail, flags, esc)
            except Exception: pass

    @staticmethod
    def on(d, kind, detail, flags, esc):
        if kind in (13, 14):
            a = Windows.active(d)
            if a and a.pid in S.own: S.own_key_at = now(); return
            if kind == 13 and detail == esc and not flags & 0x10000:
                t = now()
                if Taps.esc_at and t - Taps.esc_at < 1000:
                    Taps.esc_at = 0
                    if not S.stopped: S.stopped = True; say({"ev": "stop"})
                else: Taps.esc_at = t
            if kind == 13: Taps.took(); Taps.is_elsewhere()
        elif kind == 17:
            if not S.watching: return
            # A nudge of the desk is not taking over: 12 points within half a second are.
            t = now(); x, y, _ = Taps.pointer(d)
            if not Taps.have_moved or t - Taps.move_from > 500: Taps.have_moved, Taps.move_from, Taps.moved = True, t, (x, y)
            if abs(x - Taps.moved[0]) + abs(y - Taps.moved[1]) > 12 or S.taken:
                Taps.have_moved = False
                if S.taken: S.last_user = t
                elif not Windows.own_at(d, x, y): Taps.took()
        else:
            x, y, _ = Taps.pointer(d)
            if Windows.own_at(d, x, y): return
            if S.watching: Taps.took()
            elif detail not in (4, 5, 6, 7): Taps.is_elsewhere()

    @staticmethod
    def pulse():
        """Remembers the window the user works in, and says when they have let go for a moment."""
        d = connect()
        while True:
            rest(120)
            try:
                a = Windows.active(d)
                if a and a.pid not in S.own: S.last_outside = a.id
                if S.taken and now() - S.last_user > 1500 and not Taps.pointer(d)[2] & 0x500: say({"ev": "idle"}); S.taken = False
            except Exception: pass


# ---------- what the programs say about themselves (AT-SPI) ----------
A = lib("libatspi.so.0"); G = lib("libglib-2.0.so.0"); GO = lib("libgobject-2.0.so.0")
LOCK = threading.RLock()  # the library is not made for several threads

class Rect(Structure):
    _fields_ = [("x", c_int), ("y", c_int), ("w", c_int), ("h", c_int)]

if A:
    for name, res, args in [
        ("atspi_init", c_int, []), ("atspi_get_desktop", c_void_p, [c_int]), ("atspi_set_timeout", None, [c_int, c_int]),
        ("atspi_accessible_get_child_count", c_int, [c_void_p, c_void_p]), ("atspi_accessible_get_child_at_index", c_void_p, [c_void_p, c_int, c_void_p]), ("atspi_accessible_get_parent", c_void_p, [c_void_p, c_void_p]),
        ("atspi_accessible_get_role_name", c_void_p, [c_void_p, c_void_p]), ("atspi_accessible_get_name", c_void_p, [c_void_p, c_void_p]), ("atspi_accessible_get_description", c_void_p, [c_void_p, c_void_p]),
        ("atspi_accessible_get_process_id", c_uint, [c_void_p, c_void_p]), ("atspi_accessible_get_state_set", c_void_p, [c_void_p]), ("atspi_state_set_contains", c_int, [c_void_p, c_int]),
        ("atspi_accessible_get_attributes", c_void_p, [c_void_p, c_void_p]), ("atspi_accessible_get_component_iface", c_void_p, [c_void_p]), ("atspi_accessible_get_text_iface", c_void_p, [c_void_p]),
        ("atspi_accessible_get_selection_iface", c_void_p, [c_void_p]), ("atspi_accessible_get_document_iface", c_void_p, [c_void_p]), ("atspi_accessible_get_relation_set", c_void_p, [c_void_p, c_void_p]),
        ("atspi_accessible_clear_cache", None, [c_void_p]),
        ("atspi_component_get_extents", POINTER(Rect), [c_void_p, c_int, c_void_p]), ("atspi_component_get_accessible_at_point", c_void_p, [c_void_p, c_int, c_int, c_int, c_void_p]),
        ("atspi_text_get_character_count", c_int, [c_void_p, c_void_p]), ("atspi_text_get_text", c_void_p, [c_void_p, c_int, c_int, c_void_p]),
        ("atspi_selection_get_n_selected_children", c_int, [c_void_p, c_void_p]), ("atspi_selection_get_selected_child", c_void_p, [c_void_p, c_int, c_void_p]),
        ("atspi_document_get_document_attribute_value", c_void_p, [c_void_p, c_char_p, c_void_p]),
        ("atspi_relation_get_relation_type", c_int, [c_void_p]), ("atspi_relation_get_n_targets", c_int, [c_void_p]), ("atspi_relation_get_target", c_void_p, [c_void_p, c_int]),
    ]: sig(A, name, res, *args)
    sig(G, "g_free", None, c_void_p); sig(G, "g_hash_table_lookup", c_void_p, c_void_p, c_char_p); sig(G, "g_hash_table_unref", None, c_void_p)
    sig(GO, "g_object_unref", None, c_void_p); sig(G, "g_array_unref", None, c_void_p)

SINGLE = bool(A) and hasattr(A, "atspi_accessible_clear_cache_single")
if SINGLE: sig(A, "atspi_accessible_clear_cache_single", None, c_void_p)

def text_of(p):
    if not p: return ""
    try: return string_at(p).decode("utf-8", "replace")
    finally: G.g_free(p)

CHECKED, EDITABLE, ENABLED, FOCUSED, MULTI_LINE, PRESSED, SELECTED, SENSITIVE, SHOWING, ACTIVE, IS_DEFAULT = 4, 7, 8, 12, 17, 20, 23, 24, 25, 1, 39
KINDS = {
    "push button": "Button", "toggle button": "Button", "push button menu": "SplitButton", "combo box": "ComboBox", "check box": "CheckBox", "switch": "CheckBox", "radio button": "RadioButton",
    "entry": "Edit", "password text": "Edit", "spin button": "Spinner", "link": "Hyperlink", "menu item": "MenuItem", "check menu item": "MenuItem", "radio menu item": "MenuItem", "tearoff menu item": "MenuItem",
    "menu bar": "MenuBar", "label": "Text", "static": "Text", "heading": "Text", "caption": "Text", "image": "Image", "icon": "Image", "document web": "Document", "document frame": "Document",
    "document text": "Document", "document email": "Document", "document spreadsheet": "Document", "document presentation": "Document", "terminal": "Document", "table row": "DataItem", "table cell": "DataItem",
    "list item": "ListItem", "tree item": "TreeItem", "page tab": "TabItem", "page tab list": "Tab", "slider": "Slider", "frame": "Window", "dialog": "Window", "alert": "Window", "window": "Window",
    "file chooser": "Window", "color chooser": "Window", "font chooser": "Window", "panel": "Group", "filler": "Group", "grouping": "Group", "form": "Group", "landmark": "Group", "article": "Group",
    "scroll pane": "Pane", "split pane": "Pane", "viewport": "Pane", "layered pane": "Pane", "root pane": "Pane", "application": "Pane", "status bar": "Pane", "list": "List", "list box": "List",
    "table": "Table", "tree table": "Table", "tree": "Tree", "tool bar": "ToolBar", "scroll bar": "ScrollBar", "separator": "Thumb", "column header": "HeaderItem", "row header": "HeaderItem", "table column header": "HeaderItem",
}
PRESSABLE = {"Button", "SplitButton", "Hyperlink", "MenuItem", "TabItem", "CheckBox", "RadioButton", "ComboBox", "ListItem", "TreeItem", "Edit", "DataItem", "HeaderItem", "Slider", "Spinner"}
PAGES = {"document web", "document frame"}


class Node:
    """One thing a program shows. What it is asked for is asked once."""
    __slots__ = ("e", "_role", "_name", "_says", "_frame", "_states", "_kids", "_kind", "_text")
    def __init__(self, e):
        self.e = e; self._role = self._name = self._says = self._frame = self._states = self._kids = self._kind = self._text = None
        if SINGLE: A.atspi_accessible_clear_cache_single(e)  # without a loop of its own the library never hears that something changed
    @property
    def role(self):
        if self._role is None: self._role = text_of(A.atspi_accessible_get_role_name(self.e, None))
        return self._role
    @property
    def title(self):
        if self._name is None: self._name = clean(text_of(A.atspi_accessible_get_name(self.e, None)))
        return self._name
    @property
    def says(self):
        if self._says is None: self._says = clean(text_of(A.atspi_accessible_get_description(self.e, None)))
        return self._says
    @property
    def frame(self):
        if self._frame is None:
            self._frame = (0, 0, 0, 0)
            c = A.atspi_accessible_get_component_iface(self.e)
            if c:
                r = A.atspi_component_get_extents(c, 0, None)
                if r:
                    v = r.contents
                    if v.w > 0 and v.h > 0 and abs(v.x) < 100000 and abs(v.y) < 100000: self._frame = (v.x, v.y, v.w, v.h)
                    G.g_free(r)
                GO.g_object_unref(c)
        return self._frame
    def has(self, state):
        if self._states is None:
            s = A.atspi_accessible_get_state_set(self.e); self._states = set()
            if s:
                self._states = {k for k in (CHECKED, EDITABLE, ENABLED, FOCUSED, MULTI_LINE, PRESSED, SELECTED, SENSITIVE, SHOWING, ACTIVE, IS_DEFAULT) if A.atspi_state_set_contains(s, k)}
                GO.g_object_unref(s)
        return state in self._states
    @property
    def on(self): return self.has(SENSITIVE) or self.has(ENABLED)
    @property
    def children(self):
        if self._kids is None:
            n = A.atspi_accessible_get_child_count(self.e, None)
            self._kids = [k for k in (A.atspi_accessible_get_child_at_index(self.e, i, None) for i in range(max(0, min(n, 800)))) if k]
        return self._kids
    @property
    def parent(self):
        p = A.atspi_accessible_get_parent(self.e, None)
        return Node(p) if p else None
    @property
    def text(self):
        """What is written in it; None: it holds no text of its own."""
        if self._text is None:
            self._text = False
            t = A.atspi_accessible_get_text_iface(self.e)
            if t:
                n = A.atspi_text_get_character_count(t, None)
                self._text = text_of(A.atspi_text_get_text(t, 0, min(n, 5000), None)) if 0 < n else ""
                GO.g_object_unref(t)
        return None if self._text is False else self._text
    def attribute(self, name):
        t = A.atspi_accessible_get_attributes(self.e, None)
        if not t: return ""
        try: v = G.g_hash_table_lookup(t, name.encode()); return string_at(v).decode("utf-8", "replace") if v else ""
        finally: G.g_hash_table_unref(t)
    @property
    def secure(self): return self.role == "password text"
    @property
    def kind(self):
        """The kind of thing, in the words of Windows' reader."""
        if self._kind is None:
            r = self.role
            if r == "text": k = "Edit" if self.has(EDITABLE) else "Text"
            elif r == "menu": p = self.parent; k = "MenuItem" if p and p.role in ("menu bar", "menu") else "Menu"
            elif r in ("paragraph", "section", "block quote"): k = "Group" if self.children else "Text"
            else: k = KINDS.get(r, "Custom")
            self._kind = k
        return self._kind


class AX:
    ready = False
    @staticmethod
    def start():
        if AX.ready or not A or not G or not GO: return AX.ready
        # Programs describe their windows only when the desktop says that somebody listens; browsers ask that once, as they start.
        try: subprocess.run(["dbus-send", "--session", "--dest=org.a11y.Bus", "--print-reply", "/org/a11y/bus", "org.freedesktop.DBus.Properties.Set", "string:org.a11y.Status", "string:IsEnabled", "variant:boolean:true"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=4)
        except Exception: pass
        if A.atspi_init() not in (0, 1): return False
        A.atspi_set_timeout(1200, 3000)
        AX.ready = True
        return True

    _apps = {}
    _woken = {}
    @staticmethod
    def apps(pid):
        """What the program with this number shows."""
        desk = A.atspi_get_desktop(0)
        if not desk: return []
        if SINGLE: A.atspi_accessible_clear_cache_single(desk)
        else: A.atspi_accessible_clear_cache(desk)
        out = []
        for i in range(max(0, min(A.atspi_accessible_get_child_count(desk, None), 300))):
            a = A.atspi_accessible_get_child_at_index(desk, i, None)
            if not a: continue
            if a not in AX._apps: AX._apps[a] = A.atspi_accessible_get_process_id(a, None)
            if AX._apps[a] == pid: out.append(Node(a))
        return out

    @staticmethod
    def tops(pid):
        out = [k for a in AX.apps(pid) for k in map(Node, a.children)]
        # A Chromium browser, and every program built from one, shows bare windows until somebody asks for the attributes of one of
        # them, as a screen reader does: then it describes its pages from there on. Asked once in a while; the answer is not needed.
        if out and now() - AX._woken.get(pid, -1e9) > 3000 and all(not k.children for k in out):
            AX._woken[pid] = now()
            for k in out[:8]:
                k.attribute("class")
                r = A.atspi_accessible_get_relation_set(k.e, None)
                if r: G.g_array_unref(r)
        return out
    @staticmethod
    def window(w):
        """What the program says about this window of the screen."""
        if not w or not w.pid: return None
        best, far = None, 1e9
        for t in AX.tops(w.pid):
            f = t.frame
            if not f[2] or not t.has(SHOWING): continue
            d = abs(f[0] - w.frame[0]) + abs(f[1] - w.frame[1]) + abs(f[2] - w.frame[2]) + abs(f[3] - w.frame[3]) - (500 if w.title and t.title == w.title else 0) - (200 if t.has(ACTIVE) else 0)
            if d < far: best, far = t, d
        return best if far < 400 else None

    @staticmethod
    def name(n):
        k = n.kind
        if k == "Text": return n.title or clean(n.text) or n.says
        if n.title: return n.title
        if n.says: return n.says
        s = AX.label(n)
        if s: return s
        if k == "Edit": return clean(n.attribute("placeholder-text"))
        if k in ("Hyperlink", "Button", "SplitButton", "DataItem", "TreeItem", "TabItem", "MenuItem", "CheckBox", "RadioButton", "ListItem"): return AX.words(n)
        return ""
    @staticmethod
    def label(n):
        """The words another thing says about it."""
        s = A.atspi_accessible_get_relation_set(n.e, None)
        if not s: return ""
        class Arr(Structure): _fields_ = [("data", c_void_p), ("len", c_uint)]
        a = Arr.from_address(s)
        for r in (c_void_p * a.len).from_address(a.data) if a.data and a.len else []:
            if A.atspi_relation_get_relation_type(r) == 2 and A.atspi_relation_get_n_targets(r) > 0:
                t = A.atspi_relation_get_target(r, 0)
                if t: l = Node(t); return l.title or clean(l.text)
        return ""
    @staticmethod
    def words(n, most=8):
        """The words that stand in it."""
        said = []
        for k in AX.flat(n, cap=60, until=now() + 400)[1:]:
            if len(said) >= most: break
            if k.kind == "Edit": s = "" if k.secure else clean(k.text)
            elif k.kind == "Text": s = AX.name(k)
            else: continue
            if s: said.append(s)
        return clean(" ".join(said))

    @staticmethod
    def flat(top, cap=1500, until=float("inf"), into=lambda n: True):
        """A thing and everything in it, in the order in which it stands there. Of closed menus and of what is not shown nothing."""
        out, left = [], [top]
        while left and len(out) < cap and now() < until:
            n = left.pop()
            if not n.role: continue
            out.append(n)
            if not into(n): continue
            if n is not top and n.role in ("menu", "combo box") and not n.has(SELECTED) and not n.has(SHOWING): continue
            kids = [Node(k) for k in n.children]
            if n is not top and len(kids) > 60: kids = [k for k in kids if k.has(SHOWING)]
            left.extend(reversed(kids))
        return out

    @staticmethod
    def title(w, shown=""):
        """`shown`: what stands in the window's title bar. A program may call the window something else for a screen reader."""
        t = shown or w.title
        if w.role == "file chooser" or re.match(r"^(?:open|save|select|choose)\b.{0,24}\b(?:files?|folder|as)\b|^(?:open|save as)$", t, re.I) and w.role == "dialog": return "Save as" if re.search(r"\bsav", t, re.I) else "Open"
        return t

    last_focus = None
    @staticmethod
    def focused(d):
        """What has the keyboard: in an open menu its chosen entry, in a list the chosen one."""
        a = Windows.active(d)
        if not a: return None
        old = AX.last_focus
        if old and old[0] == a.id:
            n = Node(old[1])
            if n.has(FOCUSED) and n.has(SHOWING): return AX.chosen(n)
        tops = [t for t in AX.tops(a.pid) if t.has(SHOWING)]
        menus = [t for t in tops if t.role in ("window", "menu") and t.frame[2] and not t.has(ACTIVE)]
        for m in menus:
            hit = next((n for n in AX.flat(m, cap=200, until=now() + 300) if n.kind == "MenuItem" and (n.has(SELECTED) or n.has(FOCUSED))), None)
            if hit: return hit
        w = next((t for t in tops if t.has(ACTIVE)), None) or AX.window(a)
        if not w: return None
        # A browser leaves the mark on a part that had the keyboard before: what can be pressed or written in counts first.
        marked = [n for n in AX.flat(w, cap=2500, until=now() + 1500) if n.has(FOCUSED)]
        hit = next((n for n in marked if n.kind in PRESSABLE), None) or (marked[-1] if marked else None)
        if not hit: return w
        AX.last_focus = (a.id, hit.e)
        return AX.chosen(hit)
    @staticmethod
    def chosen(n):
        if n.role in ("list", "list box", "table", "tree", "tree table", "layered pane", "page tab list", "menu"):
            s = A.atspi_accessible_get_selection_iface(n.e)
            if s:
                k = A.atspi_selection_get_selected_child(s, 0, None) if A.atspi_selection_get_n_selected_children(s, None) > 0 else None
                GO.g_object_unref(s)
                if k: return Node(k)
        return n
    @staticmethod
    def pressed_by_enter(a):
        """The button that enter presses in the window with the keyboard, also when something else has the keyboard."""
        w = AX.window(a)
        if not w or w.role not in ("dialog", "alert", "file chooser"): return None
        for n in AX.flat(w, cap=400, until=now() + 500):
            if n.role == "push button" and n.has(IS_DEFAULT) and n.on: return cut(AX.name(n) or "OK", 200)
        return None

    # ---------- one thing ----------
    @staticmethod
    def small(n): return 0 < n.frame[3] < 260
    @staticmethod
    def pick(n):
        above, best, x = [], None, n
        for i in range(6):
            if not x or x.role in ("application", ""): break
            above.append(x)
            if best is None and x.kind in PRESSABLE and (i == 0 or AX.small(x)): best = i
            if best is not None and len(above) - best > 3: break
            x = x.parent
        if not above: return None
        return (above[best] if best is not None else above[0]), above, best is not None
    @staticmethod
    def read(n, written=False):
        got = AX.pick(n) if n else None
        if not got: return None
        c, above, can = got
        kind, name = c.kind, cut(AX.name(c), 200)
        m = {"name": name, "type": kind, "around": [s for s in (AX.name(a) for a in above if a.e != c.e) if s and len(s) <= 200 and s != name], "pressable": can}
        secret = c.secure or above[0].secure
        # An entry of an open list to choose from.
        if kind == "MenuItem" and any(a.role == "combo box" for a in above): m["type"] = kind = "ListItem"; m["choice"] = True
        if secret: m["password"] = True
        f = c.frame
        if f[2] > 0: m.update(left=f[0], top=f[1], w=f[2], h=f[3], high=f[3])
        if sum(ch.isalnum() for ch in name) <= 2 and kind != "Document" and c.says and c.says != name: m["tip"] = cut(c.says, 200)
        if c.role in PAGES and not c.has(EDITABLE): m["fixed"] = True
        if kind == "Edit": m["lines"] = c.has(MULTI_LINE)
        if kind == "ComboBox": m["options"] = []  # it opens, and then its entries are there
        if written and not secret:
            v = AX.written(c, kind)
            if v is not None: m["value"] = cut(v, 2000)
        return m
    @staticmethod
    def written(n, kind):
        """What stands in a field; None: it does not say."""
        if n.secure or kind == "Document" or re.search("passw", AX.name(n), re.I): return None
        if kind in ("Edit", "Spinner"): return clean(n.text)
        if kind == "ComboBox":
            v = clean(n.text)
            if v: return v
            lists = [Node(k) for k in n.children][:4]
            entries = [e for l in [n] + lists for e in [Node(k) for k in l.children][:200] if e.kind in ("MenuItem", "ListItem")]
            chosen = next((k for k in entries if k.has(SELECTED) or k.has(CHECKED)), None)
            return clean(chosen.title) if chosen else None if entries else n.title  # GTK's list is called by what is chosen
        return cut(AX.words(n, most=40), 2000) if kind in ("Group", "Custom", "Pane") else None

    # ---------- at a place ----------
    @staticmethod
    def hit(n, x, y):
        c = A.atspi_accessible_get_component_iface(n.e)
        if not c: return None
        try: k = A.atspi_component_get_accessible_at_point(c, x, y, 0, None)
        finally: GO.g_object_unref(c)
        return Node(k) if k else None
    @staticmethod
    def under(d, x, y, w=None):
        """What stands at this place, as deep as the program says it."""
        w = w or Windows.at(d, x, y)
        if not w or not w.pid: return None
        tops = [t for t in AX.tops(w.pid) if t.has(SHOWING) and inside(t.frame, x, y)]
        if not tops: return None
        area = lambda t: abs(t.frame[2] * t.frame[3] - w.frame[2] * w.frame[3]) + abs(t.frame[0] - w.frame[0]) + abs(t.frame[1] - w.frame[1])
        n = min(tops, key=area)
        for _ in range(40):
            k = AX.hit(n, x, y)
            if not k or k.e == n.e or not k.role: break
            # A closed list names one of its entries for its own place: the list is what stands there.
            if n.role == "combo box" and not k.has(SHOWING): break
            if k.role in ("menu", "menu item", "list item") and not k.has(SHOWING):
                up = k.parent
                for _ in range(3):
                    if not up or up.role == "combo box": break
                    up = up.parent
                if up and up.role == "combo box": n = up
                break
            n = k
        # Some programs only name the part of the window; the smallest thing in there that can be pressed at this place is looked for.
        if n.kind in ("Pane", "Window", "Group", "Custom", "Menu", "List", "Tab", "ToolBar", "Table", "Tree", "MenuBar"):
            best, left, seen = None, [Node(k) for k in n.children], 0
            while left and seen < 300:
                k = left.pop(); seen += 1
                f = k.frame
                if f[2] and not inside(f, x, y): continue
                if not k.has(SHOWING): continue
                left.extend(Node(c) for c in k.children)
                if not f[2]: continue
                if best is None or f[2] * f[3] < best.frame[2] * best.frame[3] or (k.kind in PRESSABLE and best.kind not in PRESSABLE and f[2] * f[3] <= best.frame[2] * best.frame[3] * 4): best = k
            if best: n = best
        return n
    @staticmethod
    def in_page(n):
        x = n
        for _ in range(40):
            if not x: return False
            if x.role in PAGES: return True
            if x.role in ("frame", "application"): return False
            x = x.parent
        return False

    FILLER = {"the", "button", "link", "icon", "field", "box", "tab", "menu", "item", "entry", "text", "bar", "row", "and", "for", "with"}
    L = r"[^\W\d_]"
    TOKEN = re.compile(r"[×÷≤≥≠√±²³¹⁰⁴-⁹]|[+^=<>*/%(-]|\d+(?:[.,/:]\d+)*" + L + r"{0,3}(?!" + L + r")|\d+(?:[.,/:]\d+)*|" + L + "+")
    AHEAD = re.compile(r"\s{0,2}(?:[\d(√=+\-]|" + L + "(?!" + L + "))")
    @staticmethod
    def words_of(s):
        """Words, numbers ("2x" is one) and the signs of a formula; "A" is an answer, "a" only a word."""
        s = s.replace("\u2212", "-").replace("\u2013", "-")
        out = []
        for m in AX.TOKEN.finditer(s):
            w, pre, post = m.group(), s[:m.start()], s[m.end():]
            if len(w) == 1 and w in "+^=<>*/%(-":
                ahead = bool(AX.AHEAD.match(post))
                if w in "+^=<>*": ok = ahead and not re.search(r"(?:[Cc]trl|[Aa]lt|[Ss]hift|[Cc]md)\s?$", pre)
                elif w in "-/":
                    ok = ahead and bool(re.search(r"(?:[\d)²³]|\d" + AX.L + r"{1,3}|(?<!" + AX.L + ")" + AX.L + r")\s{0,2}$", pre))
                    if not ok and w == "-": ok = not re.search(r"[^\W_]$", pre) and bool(re.match(r"[\d(√]|" + AX.L + "(?!" + AX.L + ")", post))
                elif w == "%": ok = bool(re.search(r"\d\s?$", pre))
                else: ok = bool(re.search(r"(?:[\d)]|(?<!" + AX.L + ")" + AX.L + ")$", pre))
                if not ok: continue
            out.append(w if w == "A" else w.lower())
        return out
    @staticmethod
    def alike(name, aim):
        # Whole words, never letters inside of one: "1" is not "12" and "2x + 3" is not "2x - 3", or a click on one answer of a test goes to its neighbour.
        name, aim = name.strip(), aim.strip()
        if not name or not aim: return False
        n, a = AX.words_of(name), AX.words_of(aim)
        if not n or not a: return name == aim or name in aim.split(" ")
        if len(name) > 1 and len(aim) > 1 and any(ord(c) >= 0x2E80 for c in name) and (name in aim or aim in name): return True  # Chinese and Japanese write no spaces
        number = lambda w: w[0].isdigit()
        sign = lambda w: not w[0].isdigit() and not w[0].isalpha()
        numbers = [w for w in a if number(w)]
        if len(n) == 1 and number(n[0]) and len(set(numbers)) > 1: return False
        def holds(whole, part):
            if len(part) > len(whole): return False
            more = len([w for w in whole if sign(w)]) - len([w for w in part if sign(w)])
            for i in range(len(whole) - len(part) + 1):
                if whole[i:i + len(part)] == part and (more == 0 or (more == 1 and i > 0 and whole[i - 1] == "=" and i + len(part) == len(whole))): return True
            return False
        if holds(a, n) or holds(n, a): return True
        if any(w not in n for w in numbers) or [w for w in n if sign(w)] != [w for w in a if sign(w)]: return False
        words = [w for w in a if len(w) > 2 and not number(w) and w not in AX.FILLER]
        return bool(words) and len([w for w in words if any(x == w or (len(w) > 3 and x.startswith(w)) for x in n)]) * 2 > len(words)

    @staticmethod
    def at(d, x, y, near):
        e = AX.under(d, x, y)
        here = AX.read(e)
        m = here or {"name": "", "type": "", "around": [], "pressable": False}
        px, py = x, y
        m["x"], m["y"] = x, y
        # The model points a little beside a small thing now and then: look for what it named, close by.
        if near and here and not (here["pressable"] and AX.alike(here["name"], near)):
            until, found = now() + 900, False
            for r in (14, 28, 44):
                for k in range(8):
                    if now() > until or found: break
                    qx, qy = round(x + r * math.cos(k * math.pi / 4)), round(y + r * math.sin(k * math.pi / 4))
                    if Windows.own_at(d, qx, qy): continue
                    there = AX.under(d, qx, qy)
                    c = AX.read(there)
                    if not c or not c["pressable"] or not AX.alike(c["name"], near): continue
                    px, py = qx, qy
                    if 0 < c.get("w", 0) <= 400 and c.get("h", 0) <= 120: px, py = int(c["left"] + c["w"] / 2), int(c["top"] + c["h"] / 2)
                    c["x"], c["y"] = px, py
                    m, e, found = c, there, True
        AX.describe(d, m, Windows.at(d, px, py))
        return m

    # ---------- around it ----------
    @staticmethod
    def box(n, near=None):
        """The words and the buttons around a control, the nearest ones: what a "Yes" there answers, and which button enter in a field would press.
        `near`: only the words at this place. Raises when nobody can say: "nothing there" would be a promise."""
        nobody = Problem("This program does not say what stands around it, so it is not known what this would do. Look again.")
        got = AX.pick(n) if n else None
        if not got: raise nobody
        c = got[0]
        texts, buttons, fields = [], [], []
        def put(to, k, at):
            s = cut(AX.name(k), 300)
            if len(s) > 1 and s not in to: to.insert(min(at, len(to)), s)
        holds = c.kind in ("Document", "Pane", "Window", "Group", "Custom")
        up, i, looked = c, 0, False
        while i < 24:
            if i > 0 or not holds: up = up.parent if up else None
            i += 1
            if not up or up.role in ("application", ""): break
            window = up.kind == "Window" or up.role in PAGES
            if not window and len(up.children) < 2 and not holds: continue  # a shell around one thing
            looked = True
            room = up.frame
            every = [k for k in AX.flat(up, cap=1500, until=now() + 3000) if k.kind in ("Text", "Button", "SplitButton", "Edit", "ComboBox") or k.e == c.e]
            every = [k for k in every if k.frame[2] > 0 and (not room[2] or (k.frame[0] < room[0] + room[2] and k.frame[0] + k.frame[2] > room[0] and k.frame[1] < room[1] + room[3] and k.frame[1] + k.frame[3] > room[1]))]
            here = next((j for j, k in enumerate(every) if k.e == c.e), -1)
            button = lambda k: k.kind in ("Button", "SplitButton")
            text = lambda k: k.kind == "Text"
            texts, buttons, fields = [], [], []
            for k in [k for k in every if k.kind in ("Edit", "ComboBox")][:6]:
                v = AX.written(k, k.kind)
                if v: fields.append(cut(v, 200))
            # The nearest words come before a button, the small print behind it.
            k = max(here, 0) - 1
            while k >= 0 and len(texts) < 6:
                if text(every[k]): put(texts, every[k], 0)
                k -= 1
            most, k = len(texts) + 4, here + 1
            while k < len(every) and len(texts) < most:
                if text(every[k]): put(texts, every[k], len(texts))
                k += 1
            k = here + 1
            while k < len(every) and len(buttons) < 12:
                if button(every[k]): put(buttons, every[k], len(buttons))
                k += 1
            most, k = len(buttons) + 6, here - 1
            while k >= 0 and len(buttons) < most:
                if button(every[k]): put(buttons, every[k], len(buttons))
                k -= 1
            if here < 0:
                for q in [q for q in every if text(q) and "?" in AX.name(q)][:8]: put(texts, q, 0)
            if near:
                texts = []
                for q in every:
                    if not text(q) or len(texts) >= 12: continue
                    f = q.frame
                    dx, dy = max(0, f[0] - near[0], near[0] - f[0] - f[2]), max(0, f[1] - near[1], near[1] - f[1] - f[3])
                    if dx * dx + dy * dy <= 160 * 160: put(texts, q, len(texts))
                if not window: continue
            if window or (texts and buttons): break
        if not looked: raise nobody
        return {"texts": texts, "buttons": buttons, "fields": fields}

    # ---------- all of a window ----------
    @staticmethod
    def list(d, part, find, words):
        w = Windows.outside(d)
        top = AX.window(w)
        if not top: raise Problem("This window does not tell the desktop about its controls. Go by the picture.")
        roots = [t for t in AX.tops(w.pid) if t.e != top.e and t.has(SHOWING) and t.role in ("window", "menu") and t.frame[2]] + [top]
        until, items, seen = now() + 8000, [], set()
        px, py, pw, ph = part
        for r in roots:
            every = AX.flat(r, cap=4000, until=until)
            views = [n.frame for n in every if n.role in ("scroll pane", "viewport") or n.role in PAGES]
            for n in every:
                if len(items) >= 150: break
                k = n.kind
                if not (k in PRESSABLE or k == "Document" or (words and k == "Text")) or n.e in seen: continue
                f = n.frame; mx, my = f[0] + f[2] // 2, f[1] + f[3] // 2
                if f[2] < 3 or f[3] < 3 or not inside((px, py, pw, ph), mx, my) or not inside(r.frame if r.frame[2] else (px, py, pw, ph), mx, my) or not n.has(SHOWING): continue
                # What is scrolled away lies outside of the part that shows it.
                if views and not any(inside(v, mx, my) for v in views if v[2]) and AX.in_page(n): continue
                seen.add(n.e)
                name = clean(AX.name(n))
                if not name and k not in ("Edit", "ComboBox", "RadioButton", "CheckBox"): continue
                if find and not AX.alike(name, find): continue
                one = {"name": cut(name, 90), "type": k, "x": mx, "y": my, "w": f[2], "h": f[3], "on": n.on}
                # Whether it holds an answer: only yes or no goes out, never what stands in it.
                if k in ("RadioButton", "CheckBox"): one["set"] = n.has(CHECKED)
                elif k in ("Edit", "ComboBox") and not n.secure and n.text is not None: one["set"] = bool(n.text.strip())
                if "set" in one: one["id"] = str(n.e)
                if k == "RadioButton":
                    try:
                        pos, size = int(n.attribute("posinset") or 0), int(n.attribute("setsize") or 0)
                        if 0 < pos <= size: one["pos"], one["size"] = pos, size
                    except ValueError: pass
                items.append(one)
        m = {"items": items}
        AX.describe(d, m, w, top)
        return m

    @staticmethod
    def describe(d, m, w, top=None):
        """Which program and window it is."""
        m.pop("left", None); m.pop("top", None)
        m.update(app=app_of(w.pid) if w else "", bundle=w.cls if w else "", title="", clip=S.clip)
        if not w: return
        if w.pid in S.own: m["own"] = True
        try: top = top or (AX.window(w) if AX.ready else None)
        except Exception: top = None
        m["title"] = cut(AX.title(top, w.title) if top else w.title, 500)
        m["mid_x"], m["mid_y"], m["win"] = w.frame[0] + w.frame[2] // 2, w.frame[1] + w.frame[3] // 2, w.id


# ---------- passwords on the screen ----------
# A picture shows the whole screen, not only the window in front. So this looks many times a second whether a window that holds passwords can be
# seen anywhere, and remembers when it last could: a picture was taken a moment before anybody asks about it.
class Secrets:
    lock = threading.Lock()
    apps = titles = None
    since = at = scanned = -1.0
    name = ""
    d = None
    SETTINGS = re.compile(r"^\W*(?:Settings|Einstellungen|Configuraci|Param|Impostazioni|Instellingen|Configura|Extensions?\b|New Tab|Passwords?\b|Logins?\b)")
    ADDRESS = re.compile(r"^(?:edge|chrome|brave|opera|vivaldi|about):(?://)?(?:settings/.*(?:password|payment|wallet)|password-manager|wallet|logins)|^(?:chrome-|moz-)?extension://", re.I)
    BROWSERS = re.compile(r"^(?:chrome|chromium\S*|google-chrome\S*|msedge|microsoft-edge\S*|brave\S*|opera|vivaldi\S*|firefox\S*|librewolf|waterfox|zen\S*|floorp|epiphany|thorium\S*)$")
    THROUGH = re.compile(r"^(?:gnome-terminal\S*|konsole|xterm|kitty|alacritty|wezterm\S*|tilix|xfce4-terminal|terminator|foot|ghostty)$")
    # The lists that come with `guard` name programs as Windows does; these are the ones only Linux has, by program or by the class of the window.
    SAFES = re.compile(r"^(?:seahorse|org\.gnome\.seahorse\S*|secrets|org\.gnome\.world\.secrets|gnome-passwordsafe|kwalletmanager\d*|kwalletd\d*|gnome-keyring\S*|keepassxc|org\.keepassxc\.\S*|keepass2?|bitwarden\S*|com\.bitwarden\.\S*|1password\S*|enpass|buttercup|qtpass|pass(?:word)?-?store\S*|lastpass\S*|dashlane\S*|proton-?pass\S*|nordpass\S*|keeper\S*|gcr-prompter|pinentry\S*)$", re.I)
    pages = {}  # window: (title, what its page says, when it was asked)

    @staticmethod
    def guard(a, t):
        with Secrets.lock:
            started = Secrets.apps is not None
            Secrets.apps, Secrets.titles = re.compile(a, re.I), re.compile(t, re.I)
        if started: return
        def looking():
            Secrets.d = connect()
            try: AX.start()  # with the hands off nothing else starts the reader, and a browser's page could not be asked
            except Exception: pass
            while True:
                try: Secrets.scan(Secrets.d)
                except Exception: pass
                rest(100)
        threading.Thread(target=looking, daemon=True).start()

    @staticmethod
    def page(w, fresh=False):
        """What a browser's page of settings is about: its title alone can be only "Settings"."""
        if not Secrets.BROWSERS.match(app_of(w.pid)) or (w.title and not Secrets.SETTINGS.match(w.title)) or (not w.title and (w.frame[2] < 140 or w.frame[3] < 100)): return ""
        old = Secrets.pages.get(w.id)
        if old and old[0] == w.title and (not fresh and now() - old[2] < 700): return old[1]
        says = "?"  # nobody can say then that there are none
        if AX.ready and LOCK.acquire(timeout=1.5):
            try:
                says, top = "", AX.window(w)
                for n in AX.flat(top, cap=600, until=now() + 1200, into=lambda n: n.role not in PAGES) if top else []:
                    if n.role not in PAGES: continue
                    address = ""
                    doc = A.atspi_accessible_get_document_iface(n.e)
                    if doc: address = text_of(A.atspi_document_get_document_attribute_value(doc, b"DocURL", None)); GO.g_object_unref(doc)
                    if Secrets.titles.search(n.title) or Secrets.apps.search(n.title) or Secrets.ADDRESS.search(address): says = n.title or "passwords"; break
            except Exception: says = "?"
            finally: LOCK.release()
        Secrets.pages[w.id] = (w.title, says, now())
        if len(Secrets.pages) > 200: Secrets.pages.clear()
        return says

    @staticmethod
    def less(r, by):
        """The parts of `r` that `by` does not cover."""
        x0, y0, x1, y1 = max(r[0], by[0]), max(r[1], by[1]), min(r[0] + r[2], by[0] + by[2]), min(r[1] + r[3], by[1] + by[3])
        if x0 >= x1 or y0 >= y1: return [r]
        return [p for p in [(r[0], r[1], r[2], y0 - r[1]), (r[0], y1, r[2], r[1] + r[3] - y1), (r[0], y0, x0 - r[0], y1 - y0), (x1, y0, r[0] + r[2] - x1, y1 - y0)] if p[2] > 0 and p[3] > 0]

    @staticmethod
    def in_sight(d, fresh=False):
        """The first window with passwords of which a part can be seen: from the front to the back, less what stands before it."""
        before = []
        for w in Windows.all(d):
            if w.frame[2] <= 12 or w.frame[3] <= 12: continue
            app = app_of(w.pid)
            cls = (w.cls or "").lower()
            s = (app or cls or w.title or "passwords") if any(n and (Secrets.apps.search(n) or Secrets.SAFES.match(n)) for n in (app, cls)) or (w.title and Secrets.titles.search(w.title)) else Secrets.page(w, fresh)
            if s:
                left = [w.frame]
                for b in before: left = [p for r in left for p in Secrets.less(r, b)]
                if any(p[2] > 12 and p[3] > 12 for p in left): return s
            # Only a window that is surely not see-through hides what is behind it.
            if not w.override and w.pid not in S.own and not Secrets.THROUGH.match(app) and not Windows.through(d, w): before.append((w.frame[0] + 6, w.frame[1] + 6, w.frame[2] - 12, w.frame[3] - 12))
        return ""

    @staticmethod
    def scan(d, fresh=False):
        found = Secrets.in_sight(d, fresh)
        with Secrets.lock:
            t = now()
            if Secrets.since < 0 or t - Secrets.scanned > 1000: Secrets.since = t  # the computer slept, or this did not run: nobody knows
            Secrets.scanned = t
            if found: Secrets.at, Secrets.name = t, found

    _own = None
    @staticmethod
    def see(since):
        """Could passwords be seen at any time from `since` (milliseconds since 1970) until now? Only somebody who looked all that time can say."""
        if Secrets.apps is None: raise Problem("It was not told what to look for.")
        asked = now()
        Secrets._own = Secrets._own or connect()
        Secrets.scan(Secrets._own, True)  # the picture was taken before this question: each page says once more what it shows
        with Secrets.lock:
            start = now() - max(0.0, time.time() * 1000 - since)
            if Secrets.at >= 0 and Secrets.at >= min(start, asked): return {"secret": "passwords" if Secrets.name == "?" else Secrets.name}
            if Secrets.since < 0 or Secrets.since > start: raise Problem("It has not looked for that long.")
            return {"secret": ""}


# ---------- moving, pressing, typing ----------
class Keys:
    NAMED = {"enter": 0xFF0D, "tab": 0xFF09, "space": 0x20, "backspace": 0xFF08, "esc": 0xFF1B, "delete": 0xFFFF, "insert": 0xFF63, "home": 0xFF50, "end": 0xFF57, "pageup": 0xFF55, "pagedown": 0xFF56,
             "left": 0xFF51, "up": 0xFF52, "right": 0xFF53, "down": 0xFF54, "printscreen": 0xFF61, "volumeup": 0x1008FF13, "volumedown": 0x1008FF11, "volumemute": 0x1008FF12, "playpause": 0x1008FF14,
             "nexttrack": 0x1008FF17, "prevtrack": 0x1008FF16, **{"f%d" % i: 0xFFBD + i for i in range(1, 25)}}
    MODS = {"ctrl": 0xFFE3, "macctrl": 0xFFE3, "alt": 0xFFE9, "shift": 0xFFE1, "win": 0xFFEB}
    layout, spare, lent, turn = {}, [], {}, 0

    @staticmethod
    def learn(d):
        """Where each letter is on this keyboard, in the layout that is switched on now."""
        low, high, per = c_int(), c_int(), c_int()
        X.XDisplayKeycodes(d, byref(low), byref(high))
        p = X.XGetKeyboardMapping(d, low.value, high.value - low.value + 1, byref(per))
        if not p: return
        try: syms = list((c_ulong * ((high.value - low.value + 1) * per.value)).from_address(p))
        finally: X.XFree(p)
        state = (c_ubyte * 32)(); group = 0
        if X.XkbGetState(d, 0x100, byref(state)) == 0: group = state[0] & 3
        if per.value < group * 2 + 2: group = 0
        far = group >= 2  # this list holds two layouts only: with a third or fourth switched on, every sign is lent a key instead
        if far: group = 0
        out, spare, lent = {}, [], set(Keys.lent.values())
        for code in range(low.value, high.value + 1):
            row = syms[(code - low.value) * per.value:(code - low.value + 1) * per.value]
            if code in lent: continue
            if not any(row): spare.append(code); continue
            for level in (0, 1):
                s = row[group * 2 + level] or (row[level] if group else 0)
                if far and not (s == 0x20 or 0xFD00 <= s <= 0xFFFF or s >= 0x10000000): continue
                if s and s not in out: out[s] = (code, level)
        Keys.layout, Keys.spare = out, spare[-8:]

    @staticmethod
    def sym(c):
        n = ord(c)
        return n if 0x20 <= n < 0x7F or 0xA0 <= n < 0x100 else 0x01000000 | n
    @staticmethod
    def code(d, sym):
        """The key that writes this sign, and whether shift goes with it. A sign the keyboard does not have is lent a key nobody uses."""
        if sym in Keys.layout: return Keys.layout[sym]
        if sym in Keys.lent: return Keys.lent[sym], 0
        if not Keys.spare: raise Problem("This keyboard cannot write that sign.")
        code = Keys.spare[Keys.turn % len(Keys.spare)]; Keys.turn += 1
        for s, k in list(Keys.lent.items()):
            if k == code: del Keys.lent[s]
        # The sign twice: a key with one letter alone would write its other case with Shift or Caps Lock.
        X.XChangeKeyboardMapping(d, code, 2, (c_ulong * 2)(sym, sym), 1); X.XSync(d, 0)
        Keys.lent[sym] = code
        rest(25)  # the programs hear of the new key first
        return code, 0
    @staticmethod
    def give_back(d):
        for code in set(Keys.lent.values()): X.XChangeKeyboardMapping(d, code, 1, (c_ulong * 1)(0), 1)
        Keys.lent.clear(); X.XSync(d, 0)

    @staticmethod
    def post(d, code, down):
        sent(13 if down else 14, code)
        XT.XTestFakeKeyEvent(d, code, 1 if down else 0, 0); X.XSync(d, 0)
    @staticmethod
    def write(d, c):
        sym = Keys.sym(c)
        code, shift = Keys.code(d, sym)
        if shift: Keys.post(d, Keys.layout.get(0xFFE1, (50, 0))[0], True)
        Keys.post(d, code, True); Keys.post(d, code, False)
        if shift: Keys.post(d, Keys.layout.get(0xFFE1, (50, 0))[0], False)
    @staticmethod
    def press(d, name, shift=False): Keys.chord(d, (["shift"] if shift else []) + [name])
    @staticmethod
    def chord(d, names, during=lambda: None):
        """Presses these together; `during` runs while they are down."""
        down, shift = [], False
        for n in [n for n in names if n in Keys.MODS]:
            code = X.XKeysymToKeycode(d, Keys.MODS[n])
            if code and code not in down: down.append(code)
        plain = []
        for n in [n for n in names if n not in Keys.MODS]:
            if n in Keys.NAMED: code, level = Keys.code(d, Keys.NAMED[n])
            elif len(n) == 1: code, level = Keys.code(d, Keys.sym(n))
            else: raise Problem('There is no key "%s" on this keyboard.' % n)
            shift = shift or bool(level)
            plain.append(code)
        if shift:
            code = X.XKeysymToKeycode(d, 0xFFE1)
            if code and code not in down: down.append(code)
        pressed = []
        try:
            for code in down + plain: Keys.post(d, code, True); pressed.append(code); rest(12)
            during()
        finally:
            for code in reversed(pressed): Keys.post(d, code, False)


class Mouse:
    @staticmethod
    def at(d): x, y, _ = Taps.pointer(d); return x, y
    @staticmethod
    def go(d, x, y):
        sent(17)
        XT.XTestFakeMotionEvent(d, -1, int(round(x)), int(round(y)), 0); X.XSync(d, 0)
    @staticmethod
    def button(d, n, down):
        sent(15 if down else 16, n)
        XT.XTestFakeButtonEvent(d, n, 1 if down else 0, 0); X.XSync(d, 0)
    @staticmethod
    def check():
        if S.stopped: raise Problem("The user stopped it.", "stopped")
        if S.taken: raise Problem("The user has the mouse now.", "taken")
        if not S.armed: raise Problem("It was not started.", "stopped")
    @staticmethod
    def pause(ms):
        until = now() + ms
        while now() < until: Mouse.check(); rest(min(15, max(1, until - now())))
        Mouse.check()
    @staticmethod
    def glide(d, x, y, speed=None):
        Mouse.check()
        speed = S.speed if speed is None else speed
        fx, fy = Mouse.at(d); far = math.hypot(x - fx, y - fy)
        ms = min(90, 20 + far * 0.05) if speed == 2 else 420 + far * 0.45 if speed == 0 else 180 + far * 0.16
        began = now()
        while far > 1:
            t = min(1.0, (now() - began) / min(ms, 1400)); k = t * t * (3 - 2 * t)
            Mouse.check()
            Mouse.go(d, fx + (x - fx) * k, fy + (y - fy) * k)
            if t >= 1: break
            rest(8)
        Mouse.go(d, x, y)
        rest(10 if speed == 2 else 30)
    @staticmethod
    def allowed(d, x, y):
        Mouse.check()
        if Windows.own_at(d, x, y): raise Problem("IMPEX's own window is in the way there.", "own")


class Do:
    d = None
    pix = lib("libgdk_pixbuf-2.0.so.0")

    @staticmethod
    def leave_own(d):
        """From IMPEX's own box to the window the user worked in, but not while they type into the box."""
        a = Windows.active(d)
        if a and a.pid not in S.own: return
        if now() - S.own_key_at < 1200: raise Problem("The user is typing to IMPEX.", "typing")
        if not Windows.bring(d, Windows.outside(d)): raise Problem("No other window is in front. Click into one first.", "own")
        rest(60)
    @staticmethod
    def keys_outside(d):
        Mouse.check(); Do.leave_own(d)
        a = Windows.active(d)
        if a and a.pid in S.own: raise Problem("IMPEX's own window is in front.", "own")
    @staticmethod
    def in_front(d): a = Windows.active(d); return a.id if a else 0

    @staticmethod
    def still_there(m, look, win, written):
        """What was judged must be what is there when the key or the button goes down."""
        was = m.get("was")
        if not isinstance(was, dict): return
        if isinstance(was.get("win"), (int, float)) and int(was["win"]) != win: raise Problem("Another window is there now.", "changed")
        if not isinstance(was.get("type"), str): return
        with LOCK: there = AX.read(look(), written) if AX.ready else None
        there = there or {"name": "", "type": ""}
        name, before = there["name"], str(was.get("name", ""))
        # "Pause 0:12" is "Pause 0:13" by now. That counts as the same only where nothing had to be asked.
        if was.get("loose"): name, before = re.sub(r"\d+", "0", name), re.sub(r"\d+", "0", before)
        if name != before or there["type"] != was["type"]: raise Problem("Something else is there now.", "changed")
    @staticmethod
    def to_front(d, x, y):
        """The first click into a window that is not in front only brings it there with some window managers."""
        w = Windows.at(d, x, y)
        if not w or w.override or w.pid in S.own or Do.in_front(d) == w.id or not prop(d, w.id, "WM_STATE", 2): return
        Windows.bring(d, w); rest(60)
        now_there = Windows.at(d, x, y)
        if not now_there or now_there.id != w.id: raise Problem("Another window is there now.", "changed")

    @staticmethod
    def type(d, m):
        Do.keys_outside(d)
        Do.still_there(m, lambda: AX.focused(d), Do.in_front(d), True)
        Keys.learn(d)
        text, soft = str(m.get("text", "")).replace("\r\n", "\n"), m.get("newline") == "shift"
        done, win, speed = 0, Do.in_front(d), S.speed
        # With Caps Lock on every letter would come out in the other case (the programs turn letters themselves, also those of a lent key):
        # it is off while this is written, and on again after.
        caps = bool(Taps.pointer(d)[2] & 2)
        if caps: X.XkbLockModifiers(d, 0x100, 2, 0); X.XSync(d, 0); rest(30)
        try: return Do.typed(d, text, soft, done, win, speed)
        finally:
            if caps: X.XkbLockModifiers(d, 0x100, 2, 2); X.XSync(d, 0)
    @staticmethod
    def typed(d, text, soft, done, win, speed):
        code, long = len(text) <= 24 and sum(c.isdigit() for c in text) * 2 >= len(text), len(text) >= 400
        for i, c in enumerate(text):
            Mouse.check()
            if code and done: Mouse.pause(60)  # a page can go on to the next field by itself, and that one can be for a password
            # A box that pops up in the middle would take the rest of the words for its buttons.
            a = Windows.active(d)
            if not a or a.id != win:
                why = "The user turned to IMPEX's own box" if a and a.pid in S.own else "Another window came in front (%s)" % cut(a.title if a else "", 80)
                raise Problem("%s after %d characters, so the rest was not written." % (why, done), "changed" if done == 0 else "moved")
            if c == "\n": Keys.press(d, "enter", soft)
            elif c == "\t": Keys.press(d, "tab")
            else: Keys.write(d, c)
            done += len(c.encode("utf-16-le")) // 2
            # Some programs lose letters that come faster than they draw.
            rest(30 if speed == 0 else 8 if speed == 1 and not long else 10 if i % 12 == 11 else 1)
        return {"typed": done}

    @staticmethod
    def strokes(d, m):
        x, y, win, n, root = int(m.get("x", 0)), int(m.get("y", 0)), int(m.get("win") or 0), 0, 0
        for one in m.get("strokes") or []:
            if len(one) < 2: continue
            Mouse.check()
            p = lambda i: (x + one[i], y + one[i + 1])
            w = Windows.at(d, *map(int, p(0))); there = w.id if w else 0
            if n == 0: root = there; Do.to_front(d, *map(int, p(0)))
            if there != root or (win and there != win): raise Problem("Another window is in the way of the drawing.")
            Mouse.go(d, *p(0))
            if n == 0: Mouse.pause(80); Mouse.allowed(d, *map(int, p(0)))
            rest(1)
            Mouse.button(d, 1, True)
            try:
                rest(1)
                for i in range(2, len(one) - 1, 2):
                    Mouse.check(); Mouse.go(d, *p(i))
                    rest(4 if i + 3 < len(one) else 8 if S.speed == 0 else 1.5)
            finally: Mouse.button(d, 1, False)
            n += 1
        return {"drawn": n}

    # ---------- pictures as grey values: they stay in IMPEX ----------
    @staticmethod
    def scaled(data, w, h, stride, cols, rows, order):
        """`cols` times `rows` grey values of a picture with four bytes for each point; `order`: where red, green and blue stand."""
        cols, rows = max(1, min(1600, cols)), max(1, min(1600, rows))
        r, g, b = order
        P = Do.pix
        if P:
            P.gdk_pixbuf_new_from_data.restype = c_void_p; P.gdk_pixbuf_new_from_data.argtypes = [c_char_p, c_int, c_int, c_int, c_int, c_int, c_int, c_void_p, c_void_p]
            P.gdk_pixbuf_scale_simple.restype = c_void_p; P.gdk_pixbuf_scale_simple.argtypes = [c_void_p, c_int, c_int, c_int]
            P.gdk_pixbuf_get_pixels.restype = c_void_p; P.gdk_pixbuf_get_pixels.argtypes = [c_void_p]; P.gdk_pixbuf_get_rowstride.argtypes = [c_void_p]
            whole = P.gdk_pixbuf_new_from_data(data, 0, 1, 8, w, h, stride, None, None)
            small = P.gdk_pixbuf_scale_simple(whole, cols, rows, 2) if whole else None
            if whole and not small: GO.g_object_unref(whole)
            if small:
                step = P.gdk_pixbuf_get_rowstride(small); px = string_at(P.gdk_pixbuf_get_pixels(small), step * (rows - 1) + cols * 4)
                out = bytearray()
                for y in range(rows):
                    row = px[y * step:y * step + cols * 4]
                    out.extend((x * 77 + v * 150 + z * 29) >> 8 for x, v, z in zip(row[r::4], row[g::4], row[b::4]))
                GO.g_object_unref(small); GO.g_object_unref(whole)
                return base64.b64encode(bytes(out)).decode()
        out = bytearray()
        for y in range(rows):
            at = min(h - 1, int((y + 0.5) * h / rows)) * stride
            for x in range(cols):
                i = at + min(w - 1, int((x + 0.5) * w / cols)) * 4
                out.append((data[i + r] * 77 + data[i + g] * 150 + data[i + b] * 29) >> 8)
        return base64.b64encode(bytes(out)).decode()
    @staticmethod
    def grey(d, x, y, w, h, cols, rows):
        if w < 1 or h < 1 or w > 20000 or h > 20000: raise Problem("There is no such place.")
        root = attrs(d, X.XDefaultRootWindow(d))
        x0, y0, x1, y1 = max(0, x), max(0, y), min(root.width, x + w), min(root.height, y + h)
        if x1 <= x0 or y1 <= y0: raise Problem("There is no such place.")
        p = X.XGetImage(d, X.XDefaultRootWindow(d), x0, y0, x1 - x0, y1 - y0, 0xFFFFFFFF, 2)
        if not p or p.contents.bits_per_pixel != 32: raise Problem("This desktop gave no picture of the screen.")
        i = p.contents
        try: data = bytearray(string_at(i.data, i.bytes_per_line * i.height))
        finally: i.destroy(cast(p, c_void_p))
        data[3::4] = b"\xff" * (len(data) // 4)  # the screen leaves the fourth byte empty; read as "see-through" every point would count as black
        data = bytes(data)
        return Do.scaled(data, x1 - x0, y1 - y0, i.bytes_per_line, cols, rows, (2, 1, 0))
    @staticmethod
    def picture(file, cols, rows):
        """A picture file, cut to the shape that is asked for. Its lowest strip, where the service writes its name, is left out."""
        P, bad = Do.pix, Problem("That picture cannot be used.")
        if not P or cols <= 0 or rows <= 0: raise bad
        for name, res, args in [("gdk_pixbuf_loader_new", c_void_p, []), ("gdk_pixbuf_loader_write", c_int, [c_void_p, c_char_p, ctypes.c_size_t, c_void_p]), ("gdk_pixbuf_loader_close", c_int, [c_void_p, c_void_p]),
                                ("gdk_pixbuf_loader_get_pixbuf", c_void_p, [c_void_p]), ("gdk_pixbuf_get_width", c_int, [c_void_p]), ("gdk_pixbuf_get_height", c_int, [c_void_p]),
                                ("gdk_pixbuf_new_subpixbuf", c_void_p, [c_void_p, c_int, c_int, c_int, c_int]), ("gdk_pixbuf_add_alpha", c_void_p, [c_void_p, c_int, c_ubyte, c_ubyte, c_ubyte]),
                                ("gdk_pixbuf_get_pixels", c_void_p, [c_void_p]), ("gdk_pixbuf_get_rowstride", c_int, [c_void_p])]: sig(P, name, res, *args)
        loader = P.gdk_pixbuf_loader_new()
        ok = P.gdk_pixbuf_loader_write(loader, file, len(file), None); ok = P.gdk_pixbuf_loader_close(loader, None) and ok
        p = P.gdk_pixbuf_loader_get_pixbuf(loader) if ok else None
        if not p: raise bad
        pw, ph = P.gdk_pixbuf_get_width(p), P.gdk_pixbuf_get_height(p)
        if pw < 16 or ph < 16 or pw * ph > 16000000: raise bad
        high = ph * 0.955; shape = min(pw / cols, high / rows)
        w, h = max(1, int(cols * shape)), max(1, int(rows * shape))
        cut = part = None
        try:
            cut = P.gdk_pixbuf_new_subpixbuf(p, int((pw - w) / 2), int((high - h) / 2), w, h)
            part = P.gdk_pixbuf_add_alpha(cut, 0, 0, 0, 0) if cut else None
            if not part: raise bad
            step = P.gdk_pixbuf_get_rowstride(part)
            data = string_at(P.gdk_pixbuf_get_pixels(part), step * (h - 1) + w * 4)
            return Do.scaled(data, w, h, step, cols, rows, (0, 1, 2))
        finally:
            for o in (part, cut, loader):
                if o: GO.g_object_unref(o)

    # ---------- opening ----------
    ALSO = {"explorer": "files", "file explorer": "files", "windows explorer": "files", "finder": "files", "file manager": "files", "notepad": "text editor", "textedit": "text editor", "wordpad": "text editor",
            "control panel": "settings", "system settings": "settings", "system preferences": "settings", "task manager": "system monitor", "activity monitor": "system monitor", "cmd": "terminal", "powershell": "terminal",
            "chrome": "google chrome", "edge": "microsoft edge", "word": "writer", "excel": "calc", "powerpoint": "impress", "vs code": "visual studio code", "vscode": "visual studio code"}
    @staticmethod
    def installed():
        """Every program of the menu: its name, also in the user's language, and the file that starts it."""
        home = os.path.expanduser("~")
        data = [os.environ.get("XDG_DATA_HOME") or home + "/.local/share"] + (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":") + ["/var/lib/flatpak/exports/share", home + "/.local/share/flatpak/exports/share", "/var/lib/snapd/desktop"]
        lang = (os.environ.get("LANG") or "").split(".")[0]; out, seen = [], set()
        for folder in data:
            try: files = sorted(os.listdir(folder + "/applications"))
            except OSError: continue
            for f in files:
                if not f.endswith(".desktop") or f in seen: continue
                seen.add(f); v = {}
                try:
                    part = ""
                    for line in open(folder + "/applications/" + f, encoding="utf-8", errors="replace"):
                        line = line.strip()
                        if line.startswith("["): part = line; continue
                        if part == "[Desktop Entry]" and "=" in line: k, s = line.split("=", 1); v.setdefault(k.strip(), s.strip())
                except OSError: continue
                if v.get("NoDisplay") == "true" or v.get("Hidden") == "true" or v.get("Type", "Application") != "Application" or not v.get("Exec"): continue
                for key in ("Name", "Name[%s]" % lang, "Name[%s]" % lang.split("_")[0], "GenericName"):
                    if v.get(key): out.append((v[key], folder + "/applications/" + f, v["Exec"]))
        return out
    @staticmethod
    def open(d, what):
        Mouse.check()
        what, before = clean(what), Do.in_front(d)
        opened = what
        quiet = dict(stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        try:
            if re.match(r"^https?://", what, re.I): subprocess.Popen(["xdg-open", what], **quiet)
            else:
                low = re.sub(r"\.(?:desktop|exe|app)$", "", what.lower()); w = Do.ALSO.get(low, low); every = Do.installed()
                def first(ok):
                    hits = [a for a in every if ok(a[0].lower())]
                    return min(hits, key=lambda a: len(a[0])) if hits else None
                best = first(lambda n: n == low) or first(lambda n: n == w) or first(lambda n: n.startswith(w)) or first(lambda n: w in n) or (first(lambda n: n in w and len(n) > 3) if len(w) > 3 else None)
                if not best: raise Problem('No app called "%s" is installed.' % cut(what, 80))
                opened = best[0]
                words = [a for a in __import__("shlex").split(best[2]) if not re.match(r"^%[a-zA-Z]$", a)]
                subprocess.Popen(words, **quiet)
        except OSError as e: raise Problem("It could not be opened: %s" % e)
        # Until its window is there, at most a few seconds; a program that was open already comes to the front by itself or not at all.
        for i in range(50):
            Mouse.pause(100)
            a = Windows.active(d)
            if a and a.pid not in S.own and a.title and (a.id != before or i > 30): break
        Mouse.pause(300)
        return {"opened": opened}

    # ---------- the requests ----------
    @staticmethod
    def one(m):
        op = str(m.get("op", ""))
        num = lambda k: int(round(m[k])) if isinstance(m.get(k), (int, float)) and not isinstance(m.get(k), bool) else 0
        x, y = num("x"), num("y")
        if op == "see": return Secrets.see(float(m.get("since") or 0))
        if S.eyes_only: raise Problem("Computer control is off: this only looks for passwords on the screen.")
        if op == "picture":
            try: file = base64.b64decode(str(m.get("data", "")), validate=True)
            except Exception: raise Problem("That picture cannot be used.")
            return {"grey": Do.picture(file, num("cols"), num("rows"))}
        d = Do.d = Do.d or connect()
        if op == "arm":
            S.own = {int(p) for p in m.get("own") or [] if isinstance(p, (int, float))}
            S.speed = 0 if m.get("speed") == "deliberate" else 2 if m.get("speed") == "fast" else 1
            S.taken = S.stopped = False; S.armed = True
            Keys.learn(d)
            with LOCK: AX.start()
            for _ in range(40):
                if S.hooked: break
                rest(50)
            return {}
        if not XT: raise Problem("This desktop lacks the part that moves the mouse (libXtst).")
        if not S.hooked: raise Problem("The desktop is just letting IMPEX in. Try again in a moment.")
        reads = op in ("front", "focus", "at", "box", "controls", "options", "files")
        if reads and not (AX.ready or AX.start()): raise Problem("This desktop has no screen reader interface (AT-SPI), so IMPEX cannot tell what a click would do.")
        if op == "front":
            with LOCK: a = {}; AX.describe(d, a, Windows.outside(d)); return a
        if op == "focus":
            f = Windows.active(d)
            if f and f.pid in S.own: Mouse.check(); Do.leave_own(d)
            with LOCK:
                f = Windows.active(d)
                a = AX.read(AX.focused(d), True) or {}
                b = AX.pressed_by_enter(f) if f else None
                if b:
                    a["press"] = b
                    if "type" not in a: a["type"], a["name"] = "Window", ""
                AX.describe(d, a, f)
            return a
        if op == "at":
            with LOCK: return AX.at(d, x, y, str(m.get("near") or ""))
        if op == "box":
            with LOCK: return AX.box(AX.focused(d) if m.get("focus") else AX.under(d, x, y), (x, y) if m.get("close") else None)
        if op == "options": return {"options": []}
        if op == "files": return {"files": []}
        if op == "controls":
            with LOCK: return AX.list(d, (x, y, num("w"), num("h")), str(m.get("find") or ""), bool(m.get("words")))
        if op == "move": Mouse.glide(d, x, y)
        elif op == "click":
            n = 3 if m.get("button") == "right" else 1
            Mouse.glide(d, x, y)
            w = Windows.at(d, x, y)
            Do.still_there(m, lambda: AX.under(d, x, y), w.id if w else 0, False)
            Mouse.allowed(d, x, y); Do.to_front(d, x, y)
            for i in range(max(1, min(3, num("count")))):
                Mouse.allowed(d, x, y)
                Mouse.button(d, n, True); rest(28); Mouse.button(d, n, False); rest(45)
        elif op == "drag":
            Mouse.glide(d, x, y)
            w = Windows.at(d, x, y)
            Do.still_there(m, lambda: AX.under(d, x, y), w.id if w else 0, False)
            Mouse.allowed(d, x, y); Do.to_front(d, x, y)
            Mouse.button(d, 1, True)
            try: Mouse.pause(120); Mouse.glide(d, num("to_x"), num("to_y"), min(1, S.speed)); Mouse.pause(100)
            finally: Mouse.button(d, 1, False)
        elif op == "strokes": return Do.strokes(d, m)
        elif op == "grey": return {"grey": Do.grey(d, x, y, num("w"), num("h"), num("cols"), num("rows"))}
        elif op == "scroll":
            if not m.get("here"): Mouse.glide(d, x, y)
            n = num("notches")
            for _ in range(min(100, abs(n))):
                Mouse.check()
                Mouse.button(d, 5 if n > 0 else 4, True); Mouse.button(d, 5 if n > 0 else 4, False)
                rest(12 if S.speed == 2 else 35)
        elif op == "type": return Do.type(d, m)
        elif op == "keys":
            Do.keys_outside(d)
            Keys.learn(d)  # the user can have gone to another keyboard
            Do.still_there(m, lambda: AX.focused(d), Do.in_front(d), True)
            for c in m.get("chords") or []: Mouse.check(); Keys.chord(d, [str(k) for k in c]); rest(160 if S.speed == 0 else 60)
        elif op == "hold":
            Do.keys_outside(d)
            Do.still_there(m, lambda: AX.focused(d), Do.in_front(d), True)
            win, until = Do.in_front(d), now() + min(60000, num("ms"))
            def during():  # another window that comes up must not get the key
                while now() < until and Do.in_front(d) == win: Mouse.pause(max(1, min(30, until - now())))
            Keys.chord(d, [str(k) for k in m.get("chord") or []], during)
        elif op == "turn":
            Do.keys_outside(d)
            dx, dy = num("dx"), num("dy"); parts = max(1, min(60, (abs(dx) + abs(dy)) // 25)); done = (0, 0)
            for i in range(1, parts + 1):
                Mouse.check()
                to = (dx * i // parts, dy * i // parts)
                sent(17)
                XT.XTestFakeRelativeMotionEvent(d, to[0] - done[0], to[1] - done[1], 0); X.XSync(d, 0)
                done = to; rest(8)
        elif op == "cursor": cx, cy = Mouse.at(d); return {"x": cx, "y": cy}
        elif op == "open": return Do.open(d, str(m.get("what", "")))
        else: raise Problem("Unknown request.")
        return {}

    @staticmethod
    def answer(m):
        try: r = Do.one(m); r["ok"] = True
        except Problem as e: r = {"ok": False, "error": e.message, "code": e.code}
        except Exception as e: r = {"ok": False, "error": "%s: %s" % (type(e).__name__, e), "code": "failed"}
        r["id"] = m.get("id", 0)
        say(r)


def worker(queue_):
    while True: Do.answer(queue_.get())

def main():
    import queue
    if os.environ.get("XDG_SESSION_TYPE") == "wayland" or os.environ.get("WAYLAND_DISPLAY") or not os.environ.get("DISPLAY"):
        say({"ev": "gone", "why": "wayland"}); sys.exit(4)
    try: connect()
    except Problem: say({"ev": "gone", "why": "no screen"}); sys.exit(3)
    work, look = queue.Queue(), queue.Queue()
    say({"ev": "ready"})
    if not S.eyes_only:
        threading.Thread(target=Taps.run, daemon=True).start()
        threading.Thread(target=Taps.pulse, daemon=True).start()
    threading.Thread(target=worker, args=(work,), daemon=True).start()
    threading.Thread(target=worker, args=(look,), daemon=True).start()
    for line in sys.stdin.buffer:
        try: m = json.loads(line.decode("utf-8", "replace"))
        except ValueError: continue
        if not isinstance(m, dict): continue
        op = m.get("op")
        if op == "stop": S.stopped = True
        elif op == "watch": S.watching = bool(m.get("on")); S.elsewhere = False
        elif op == "guard":
            S.own |= {int(p) for p in m.get("own") or [] if isinstance(p, (int, float))}
            try: Secrets.guard(str(m.get("apps", "")), str(m.get("titles", "")))
            except re.error: pass
        elif op == "see": look.put(m)
        else: work.put(m)
    try:  # it ends with its input
        if Do.d: Keys.give_back(Do.d)
    finally: os._exit(0)


if __name__ == "__main__": main()
