// The USB side of the iPhone link (ADR-0315). Apple's own driver service (the "Apple Devices" app or iTunes on Windows,
// usbmuxd elsewhere) already multiplexes TCP connections to the phone over the cable. Speaking its small protocol here
// means no program has to listen on this PC for phone control: the usual port forwarders listen on every network
// interface, and whoever reaches that port drives the phone.
//
// Protocol: a 16-byte little-endian header (length with header, version 1, message 8 = plist, tag) and an XML plist.
// After a Connect that answers Number 0 the same socket carries raw bytes to the port on the phone.
import net from "node:net";

export interface UsbPhone {
  deviceId: number;
  /** The phone's identifier. Never shown or logged: it names one person's device. */
  udid: string;
}

export type MuxAddress = { host: string; port: number } | { path: string };

export interface Usbmux {
  /** The iPhones and iPads plugged in by cable. Throws `MuxMissing` when Apple's service is not on this computer. */
  devices(): Promise<UsbPhone[]>;
  /** A raw connection to a TCP port on the phone. */
  connect(deviceId: number, port: number): Promise<net.Socket>;
}

/** Apple's USB service did not accept a connection: it is not installed or not running. */
export class MuxMissing extends Error {
  override name = "MuxMissing";
}

/** Nothing listens on that port of the phone (yet). */
export class PortClosed extends Error {
  override name = "PortClosed";
}

const HEADER = 16;
const MAX_MESSAGE = 4_000_000;
const RESULT: Record<number, string> = { 2: "the phone is no longer connected", 3: "nothing on the phone answers on that port", 5: "Apple's USB service is a different version" };

export function defaultMuxAddress(platform: NodeJS.Platform = process.platform): MuxAddress {
  return platform === "win32" ? { host: "127.0.0.1", port: 27015 } : { path: "/var/run/usbmuxd" };
}

const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function plist(values: Record<string, string | number>): string {
  const rows = Object.entries(values).map(([k, v]) => `<key>${escapeXml(k)}</key>${typeof v === "number" ? `<integer>${v}</integer>` : `<string>${escapeXml(v)}</string>`}`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>${rows.join("")}</dict></plist>`;
}

export type PlistValue = string | number | boolean | PlistValue[] | { [key: string]: PlistValue };

const unescapeXml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** The part of XML plists this service uses: dict, array, string, integer, real, true, false, data, date. */
export function parsePlist(xml: string): PlistValue {
  const tokens = [...xml.matchAll(/<(\/?)(dict|array|key|string|integer|real|true|false|data|date)\s*(\/?)>([^<]*)/g)];
  let at = 0;
  const value = (depth: number): PlistValue => {
    const t = tokens[at++];
    if (!t || t[1] || depth > 20) throw new Error("unreadable answer from Apple's USB service");
    const [, , tag, selfClosed, text] = t;
    if (tag === "true" || tag === "false") {
      if (!selfClosed) at++;
      return tag === "true";
    }
    if (tag === "dict") {
      const out: { [key: string]: PlistValue } = Object.create(null) as { [key: string]: PlistValue };
      if (selfClosed) return out;
      while (tokens[at] && !(tokens[at]![1] && tokens[at]![2] === "dict")) {
        const k = value(depth + 1);
        out[String(k)] = value(depth + 1);
      }
      at++;
      return out;
    }
    if (tag === "array") {
      const out: PlistValue[] = [];
      if (selfClosed) return out;
      while (tokens[at] && !(tokens[at]![1] && tokens[at]![2] === "array")) out.push(value(depth + 1));
      at++;
      return out;
    }
    if (selfClosed) return "";
    at++; // the closing tag
    const s = unescapeXml(text ?? "");
    return tag === "integer" || tag === "real" ? Number(s) : s;
  };
  return value(0);
}

export function muxMessage(body: Record<string, string | number>, tag = 1): Buffer {
  const xml = Buffer.from(plist({ ClientVersionString: "impex", ProgName: "impex", ...body }), "utf8");
  const head = Buffer.alloc(HEADER);
  head.writeUInt32LE(HEADER + xml.length, 0);
  head.writeUInt32LE(1, 4);
  head.writeUInt32LE(8, 8);
  head.writeUInt32LE(tag, 12);
  return Buffer.concat([head, xml]);
}

const isDict = (v: PlistValue | undefined): v is { [key: string]: PlistValue } => typeof v === "object" && v !== null && !Array.isArray(v);

export function createUsbmux(o: { address?: MuxAddress; timeoutMs?: number } = {}): Usbmux {
  const address = o.address ?? defaultMuxAddress();
  const timeoutMs = o.timeoutMs ?? 5_000;

  /** One request on a new connection: the answer, and the socket still open for a Connect. */
  const request = (body: Record<string, string | number>) => new Promise<{ answer: PlistValue; socket: net.Socket }>((resolve, reject) => {
    const socket = "path" in address ? net.connect(address.path) : net.connect(address.port, address.host);
    let got = Buffer.alloc(0);
    let connected = false;
    const fail = (e: Error) => { clearTimeout(timer); socket.destroy(); reject(e); };
    const timer = setTimeout(() => fail(connected ? new Error("Apple's USB service gave no reply") : new MuxMissing("Apple's USB service did not accept a connection")), timeoutMs);
    const onData = (chunk: Buffer) => {
      got = Buffer.concat([got, chunk]);
      if (got.length < HEADER) return;
      const size = got.readUInt32LE(0);
      if (size < HEADER || size > MAX_MESSAGE) return fail(new Error("unreadable answer from Apple's USB service"));
      if (got.length < size) return;
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      socket.pause();
      const rest = got.subarray(size);
      if (rest.length) socket.unshift(rest);
      try { resolve({ answer: parsePlist(got.subarray(HEADER, size).toString("utf8")), socket }); } catch (e) { socket.destroy(); reject(e as Error); }
    };
    const onError = (e: Error) => fail(connected ? new Error(`Apple's USB service failed: ${e.message}`) : new MuxMissing("Apple's USB service is not running on this computer"));
    const onClose = () => fail(new Error("Apple's USB service closed the connection"));
    socket.on("connect", () => { connected = true; socket.write(muxMessage(body)); });
    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("close", onClose);
  });

  return {
    async devices() {
      const { answer, socket } = await request({ MessageType: "ListDevices" });
      socket.destroy();
      const list = isDict(answer) && Array.isArray(answer.DeviceList) ? answer.DeviceList : [];
      return list.flatMap((d) => {
        if (!isDict(d) || !isDict(d.Properties)) return [];
        const { ConnectionType: kind, SerialNumber: udid } = d.Properties;
        const id = d.DeviceID;
        return kind === "USB" && typeof udid === "string" && typeof id === "number" ? [{ deviceId: id, udid }] : [];
      });
    },
    async connect(deviceId, port) {
      // The port travels in network byte order inside a little-endian integer.
      const { answer, socket } = await request({ MessageType: "Connect", DeviceID: deviceId, PortNumber: ((port & 0xff) << 8) | (port >> 8) });
      const code = isDict(answer) && typeof answer.Number === "number" ? answer.Number : -1;
      if (code !== 0) {
        socket.destroy();
        const why = RESULT[code] ?? `Apple's USB service refused the connection (code ${code})`;
        throw code === 3 ? new PortClosed(why) : new Error(why);
      }
      return socket;
    },
  };
}
