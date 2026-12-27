// A pretend Google Live API on this computer, for the tests of IMPEX Dive (ADR-0393): the same WebSocket protocol, answers from a
// script. It lets the whole way run (window, server, session, live brain) without a key and without a byte leaving the computer.
import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";

export type ClientMessage = Record<string, any>;
export interface LiveTalk {
  /** Everything the client sent, with sound and pictures counted, not kept. */
  readonly got: ClientMessage[];
  sounds: number;
  pictures: number;
  lastPicture?: Buffer;
  /** The last twenty. */
  all: Buffer[];
  say(message: object): void;
  drop(code: number, reason: string): void;
}

export interface FakeLive { url: string; talks: LiveTalk[]; close(): Promise<void> }

export async function startFakeLive(on: (message: ClientMessage, talk: LiveTalk) => void): Promise<FakeLive> {
  const talks: LiveTalk[] = [];
  const sockets = new Set<Duplex>();
  const server = http.createServer((_req, res) => { res.writeHead(404).end(); });
  server.on("upgrade", (req, socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket)).on("error", () => {});
    const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const frame = (op: number, data: Buffer) => {
      const head = data.length < 126 ? Buffer.from([0x80 | op, data.length]) : data.length < 65_536 ? Buffer.from([0x80 | op, 126, data.length >> 8, data.length & 255]) : Buffer.concat([Buffer.from([0x80 | op, 127, 0, 0, 0, 0]), Buffer.from(Uint32Array.of(data.length).buffer).reverse()]);
      if (!socket.destroyed) socket.write(Buffer.concat([head, data]));
    };
    const talk: LiveTalk = {
      got: [], sounds: 0, pictures: 0, all: [],
      say: (m) => frame(2, Buffer.from(JSON.stringify(m))), // Google sends its JSON in binary frames
      drop(code, reason) { frame(8, Buffer.concat([Buffer.from([code >> 8, code & 255]), Buffer.from(reason)])); socket.end(); },
    };
    talks.push(talk);
    let rest: Buffer = Buffer.alloc(0), whole: Buffer[] = [];
    socket.on("data", (d: Buffer) => {
      rest = Buffer.concat([rest, d]);
      for (;;) {
        if (rest.length < 2) return;
        let size = rest[1]! & 127, at = 2;
        if (size === 126) { if (rest.length < 4) return; size = rest.readUInt16BE(2); at = 4; } else if (size === 127) { if (rest.length < 10) return; size = Number(rest.readBigUInt64BE(2)); at = 10; }
        if (rest.length < at + 4 + size) return;
        const mask = rest.subarray(at, at + 4), data = Buffer.from(rest.subarray(at + 4, at + 4 + size));
        for (let i = 0; i < size; i++) data[i]! ^= mask[i & 3]!;
        const op = rest[0]! & 15, last = (rest[0]! & 128) !== 0;
        rest = rest.subarray(at + 4 + size);
        if (op === 8) { frame(8, data.subarray(0, 2)); socket.end(); return; }
        if (op === 9) { frame(10, data); continue; }
        if (op > 2) continue;
        whole.push(data);
        if (!last) continue;
        const m = JSON.parse(Buffer.concat(whole).toString("utf8")) as ClientMessage;
        whole = [];
        if (m.realtimeInput?.audio) { talk.sounds++; m.realtimeInput.audio = "sound"; } else if (m.realtimeInput?.video) { talk.pictures++; talk.lastPicture = Buffer.from(m.realtimeInput.video.data, "base64"); talk.all.push(talk.lastPicture); if (talk.all.length > 20) talk.all.shift(); m.realtimeInput.video = "picture"; } else talk.got.push(m);
        on(m, talk);
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, talks,
    close: () => new Promise((r) => { for (const s of sockets) s.destroy(); server.close(() => r()); }),
  };
}
