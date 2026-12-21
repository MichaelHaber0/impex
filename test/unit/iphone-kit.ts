// A pretend iPhone for tests (ADR-0315): Apple's USB service (usbmuxd protocol on a TCP port) in front of a small
// WebDriverAgent-like HTTP server whose screens react to taps and typing. Mocked: it says nothing about a real phone.
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { parsePlist, plist, type MuxAddress } from "../../src/iphone/usbmux.ts";

export interface El { type: string; label?: string; id?: string; value?: string; hint?: string; at?: [number, number, number, number]; hidden?: boolean; off?: boolean; children?: El[] }
export interface PhoneApp { bundleId: string; name: string; elements: El[] }

const node = (e: El): Record<string, unknown> => {
  const [x, y, width, height] = e.at ?? [0, 0, 390, 844];
  return {
    type: e.type, label: e.label ?? null, name: e.id ?? e.label ?? null, rawIdentifier: e.id ?? null, value: e.value ?? null, placeholderValue: e.hint ?? null,
    rect: { x, y, width, height }, isVisible: e.hidden ? "0" : "1", isEnabled: e.off ? "0" : "1", ...(e.children ? { children: e.children.map(node) } : {}),
  };
};
export const tree = (app: PhoneApp) => node({ type: "Application", label: app.name, children: app.elements });

export class FakePhone {
  app: PhoneApp = { bundleId: "com.apple.springboard", name: "Home Screen", elements: [] };
  locked = false;
  udid = "00008140-000A1B2C3D4E5F60";
  plugged = true;
  /** WDA runs on the phone. */
  running = true;
  /** WDA takes connections and never answers. */
  stuck = false;
  /** Paths answered with this WDA error once. */
  failOnce = new Map<string, { status: number; error: string; message?: string }>();
  /** A path fragment whose action happens but whose answer is lost. */
  loseAnswer: string | undefined;
  focus: El | undefined;
  readonly requests: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  onTap: (el: El | undefined, x: number, y: number) => void = () => {};
  onActivate: (bundleId: string) => void = () => {};
  onKeys: (text: string) => string = (t) => t;
  private session = 0;
  private wda!: http.Server;
  private mux!: net.Server;
  address!: MuxAddress;

  calls(part: string) { return this.requests.filter((r) => r.method === "POST" && r.path.includes(part)); }

  find(x: number, y: number, list = this.app.elements): El | undefined {
    for (const e of [...list].reverse()) {
      const inner = e.children && this.find(x, y, e.children);
      if (inner) return inner;
      const [l, t, w, h] = e.at ?? [0, 0, 0, 0];
      if (!e.hidden && x >= l && x <= l + w && y >= t && y <= t + h) return e;
    }
    return undefined;
  }

  async start(): Promise<this> {
    this.wda = http.createServer((req, res) => {
      const parts: Buffer[] = [];
      req.on("data", (c: Buffer) => parts.push(c));
      req.on("end", () => {
        if (this.stuck) return;
        const url = new URL(req.url!, "http://phone");
        const body = parts.length ? JSON.parse(Buffer.concat(parts).toString("utf8")) as Record<string, unknown> : {};
        this.requests.push({ method: req.method!, path: url.pathname, body });
        const lost = this.loseAnswer !== undefined && url.pathname.includes(this.loseAnswer);
        const send = (value: unknown, status = 200) => { if (lost) return void req.socket.destroy(); res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify({ value, sessionId: null })); };
        for (const [p, f] of this.failOnce) if (url.pathname.includes(p)) { this.failOnce.delete(p); return send({ error: f.error, message: f.message ?? "" }, f.status); }
        send(...this.answer(req.method!, url.pathname, body));
      });
    });
    await new Promise<void>((r) => this.wda.listen(0, "127.0.0.1", r));
    const wdaPort = (this.wda.address() as AddressInfo).port;
    this.mux = net.createServer((s) => {
      s.on("error", () => {});
      s.once("data", (d) => {
        const ask = parsePlist(d.subarray(16).toString("utf8")) as Record<string, string | number>;
        const reply = (xml: string) => { const b = Buffer.from(xml); const h = Buffer.alloc(16); h.writeUInt32LE(16 + b.length, 0); h.writeUInt32LE(1, 4); h.writeUInt32LE(8, 8); h.writeUInt32LE(1, 12); s.write(Buffer.concat([h, b])); };
        if (ask.MessageType === "ListDevices") {
          const dev = `<dict><key>DeviceID</key><integer>7</integer><key>Properties</key><dict><key>ConnectionType</key><string>USB</string><key>SerialNumber</key><string>${this.udid}</string></dict></dict>`;
          const wifi = `<dict><key>DeviceID</key><integer>9</integer><key>Properties</key><dict><key>ConnectionType</key><string>Network</string><key>SerialNumber</key><string>other</string></dict></dict>`;
          return reply(`<?xml version="1.0"?><plist version="1.0"><dict><key>DeviceList</key><array>${wifi}${this.plugged ? dev : ""}</array></dict></plist>`);
        }
        const port = ((Number(ask.PortNumber) & 0xff) << 8) | (Number(ask.PortNumber) >> 8);
        if (port !== 8100 || !this.running || Number(ask.DeviceID) !== 7) return reply(plist({ MessageType: "Result", Number: 3 }));
        reply(plist({ MessageType: "Result", Number: 0 }));
        const up = net.connect(wdaPort, "127.0.0.1");
        up.on("error", () => s.destroy());
        s.pipe(up).pipe(s);
      });
    });
    await new Promise<void>((r) => this.mux.listen(0, "127.0.0.1", r));
    this.address = { host: "127.0.0.1", port: (this.mux.address() as AddressInfo).port };
    return this;
  }

  async stop(): Promise<void> {
    this.wda.closeAllConnections();
    await Promise.all([new Promise((r) => this.wda.close(r)), new Promise((r) => this.mux.close(r))]);
  }

  private answer(method: string, path: string, body: Record<string, unknown>): [unknown, number?] {
    const inside = /^\/session\/([^/]+)(\/.*)$/.exec(path);
    if (inside && inside[1] !== `session-${this.session}`) return [{ error: "invalid session id", message: "Session does not exist" }, 404];
    const p = inside ? inside[2]! : path;
    if (method === "POST" && p === "/session") return [{ sessionId: `session-${++this.session}`, capabilities: {} }];
    if (p === "/status") return [{ ready: true, os: { version: "27.0" } }];
    if (p === "/wda/locked") return [this.locked];
    if (p === "/wda/activeAppInfo") return [{ bundleId: this.app.bundleId, name: this.app.name, pid: 1 }];
    if (p === "/source") return [tree(this.app)];
    if (p === "/screenshot") return [Buffer.from("png").toString("base64")];
    if (p === "/window/size") return [{ width: 390, height: 844 }];
    if (p === "/appium/settings" || p === "/url" || p === "/wda/dragfromtoforduration" || p === "/wda/homescreen" || p === "/wda/touchAndHold") return [null];
    if (p === "/wda/apps/activate") { this.onActivate(String(body.bundleId)); return [null]; }
    if (p === "/wda/tap") {
      const el = this.find(Number(body.x), Number(body.y));
      this.focus = el && /TextField|TextView|SearchField/.test(el.type) ? el : undefined;
      this.onTap(el, Number(body.x), Number(body.y));
      return [null];
    }
    if (p === "/element/active") return this.focus ? [{ ELEMENT: "element-active-1" }] : [{ error: "no such element", message: "no focus" }, 404];
    if (p.endsWith("/attribute/type")) return [`XCUIElementType${this.focus?.type}`];
    if (p.endsWith("/clear")) { if (this.focus) delete this.focus.value; return [null]; }
    if (p === "/wda/keys") {
      const text = (body.value as string[]).join("");
      if (this.focus && text !== "\n") this.focus.value = (this.focus.value ?? "") + this.onKeys(text);
      return [null];
    }
    return [{ error: "unknown command", message: p }, 404];
  }
}
