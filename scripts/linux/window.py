#!/usr/bin/env python3
# The window that scripts/dive-hands-check-linux.ts lets IMPEX Dive's Linux helper work on (ADR-0501): a form of GTK's own controls that says, as
# JSON lines, where they are and what was done to them. "vault": a window as a password manager shows it. "cover": a plain window to put in front.
import json, sys, threading
import gi
gi.require_version("Gtk", "3.0"); gi.require_version("Gdk", "3.0")
from gi.repository import Gdk, GLib, Gtk

def say(m): sys.stdout.write(json.dumps(m) + "\n"); sys.stdout.flush()
mode = sys.argv[1] if len(sys.argv) > 1 else "window"
w = Gtk.Window(title={"vault": "KeePassXC - Passwords", "cover": "Cover"}.get(mode, "Hands check"))
w.connect("destroy", Gtk.main_quit)
named = {}

if mode != "window":
    w.set_default_size(420, 300); w.add(Gtk.Label(label="user: me  password: hunter2" if mode == "vault" else "Nothing here"))
else:
    w.set_default_size(560, 640)
    col = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10, margin=16); w.add(col)
    def add(name, widget): named[name] = widget; col.pack_start(widget, False, False, 0); return widget
    add("Question", Gtk.Label(label="Do you want to send it?", xalign=0))
    label = Gtk.Label(label="Your name", xalign=0); col.pack_start(label, False, False, 0)
    name = add("Your name", Gtk.Entry()); label.set_mnemonic_widget(name); name.get_accessible().set_name("Your name")
    name.connect("changed", lambda e: say({"e": "text", "v": e.get_text()}))
    secret = add("Password", Gtk.Entry(visibility=False, input_purpose=Gtk.InputPurpose.PASSWORD)); secret.get_accessible().set_name("Password"); secret.set_text("hunter2")
    agree = add("I agree", Gtk.CheckButton(label="I agree")); agree.connect("toggled", lambda b: say({"e": "tick", "v": b.get_active()}))
    row = Gtk.Box(spacing=10); col.pack_start(row, False, False, 0)
    for b in ("Send", "Cancel", "7", "17"):
        button = Gtk.Button(label=b); named[b] = button; row.pack_start(button, False, False, 0)
        button.connect("button-press-event", lambda _b, ev, n=b: say({"e": "click", "b": n, "button": ev.button, "kind": int(ev.type)}) and False)
    scale = add("Volume", Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, 0, 100, 1)); scale.get_accessible().set_name("Volume")
    scale.connect("value-changed", lambda s: say({"e": "slide", "v": s.get_value()}))
    # Black on the left, white on the right, and it counts the points of a line drawn over it.
    css = Gtk.CssProvider(); css.load_from_data(b".black { background: #000; } .white { background: #fff; }")
    Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
    halves = add("Halves", Gtk.EventBox()); halves.set_size_request(-1, 80); halves.set_above_child(True)
    both = Gtk.Box(homogeneous=True); halves.add(both)
    for c in ("black", "white"):
        half = Gtk.EventBox(); half.get_style_context().add_class(c); both.pack_start(half, True, True, 0)
    drawn = []
    halves.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.BUTTON_RELEASE_MASK | Gdk.EventMask.POINTER_MOTION_MASK)
    halves.connect("button-press-event", lambda _w, ev: drawn.append([(ev.x, ev.y)]))
    halves.connect("motion-notify-event", lambda _w, ev: drawn[-1].append((ev.x, ev.y)) if drawn and ev.state & Gdk.ModifierType.BUTTON1_MASK else None)
    halves.connect("button-release-event", lambda _w, ev: say({"e": "stroke", "n": len(drawn[-1]) if drawn else 0}))
    view = Gtk.TextView(); view.get_accessible().set_name("Notes"); view.get_buffer().set_text("\n".join("line %d" % i for i in range(200)))
    view.get_buffer().connect("changed", lambda b: say({"e": "notes", "v": b.get_text(b.get_start_iter(), b.get_end_iter(), False)[:400]}))
    scroller = Gtk.ScrolledWindow(); scroller.add(view); scroller.set_size_request(-1, 150); named["Notes"] = scroller; col.pack_start(scroller, True, True, 0)
    scroller.get_vadjustment().connect("value-changed", lambda a: say({"e": "scroll", "v": a.get_value()}))
    w.connect("key-press-event", lambda _w, ev: say({"e": "key", "k": Gdk.keyval_name(ev.keyval), "state": int(ev.state) & 0x4D}) and False)

    def places():
        ok, ox, oy = w.get_window().get_origin(); out = {}
        for n, widget in named.items():
            a = widget.get_allocation(); t = widget.translate_coordinates(w, 0, 0)
            out[n] = [ox + t[0], oy + t[1], a.width, a.height]
        say({"e": "up", "places": out, "pid": __import__("os").getpid()})
        return False
    def does(what):
        if what == "dialog":
            d = Gtk.MessageDialog(transient_for=w, modal=True, message_type=Gtk.MessageType.QUESTION, buttons=Gtk.ButtonsType.NONE, text="Delete everything?")
            d.set_title("Sure?"); d.add_button("No", 0); d.add_button("Yes, delete", 1); d.set_default_response(1)
            d.connect("response", lambda dd, r: (say({"e": "answer", "v": r}), dd.destroy())); d.show_all()
        elif what == "rename": named["Send"].set_label("Sent")
        elif what == "name back": named["Send"].set_label("Send")
        elif what == "empty": name.set_text("")
        elif what == "notes": view.grab_focus(); view.get_buffer().place_cursor(view.get_buffer().get_start_iter())
        elif what == "places": places()
        GLib.timeout_add(150, lambda: say({"e": "did", "v": what}) and False)
        return False
    def read():
        for line in sys.stdin: GLib.idle_add(does, line.strip())
        GLib.idle_add(Gtk.main_quit)
    threading.Thread(target=read, daemon=True).start()
    w.connect("map-event", lambda *_: GLib.timeout_add(700, places) and False)

w.show_all()
if mode != "window": GLib.timeout_add(500, lambda: say({"e": "up"}) and False)
Gtk.main()
