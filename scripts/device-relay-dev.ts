// node scripts/device-relay-dev.ts [port]
// A local stand-in for the iMessage line and relay (ADR-0180), for testing the Windows app on this PC without the server:
// the relay on 127.0.0.1 plus two dev routes that play the phone. Never deployed, never shipped in the app.
//   POST /dev/text {"account":"+15550001111","text":"pair 1234 5678"}  -> {"handled":..., "reply":...}
//   GET  /dev/pushed                                                   -> later texts the relay pushed
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createDeviceRelay } from "../src/devicelink/relay.ts";

const port = Number(process.argv[2] ?? 7799);
const pushed: { at: string; account: string; text: string }[] = [];
const relay = createDeviceRelay({
  dbFile: path.join(os.tmpdir(), `impex-device-relay-dev-${port}.sqlite`),
  push: async (account, text) => { pushed.push({ at: new Date().toISOString(), account, text }); console.log(`push -> ${account}: ${text.slice(0, 200)}`); },
  replyWaitMs: 120_000,
});

const server = http.createServer(async (req, res) => {
  if (await relay.http(req, res)) return;
  const json = (status: number, v: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
  if (req.method === "GET" && req.url === "/dev/pushed") return json(200, pushed);
  if (req.method === "POST" && req.url === "/dev/text") {
    let body = "";
    for await (const c of req) body += c;
    const { account, text } = JSON.parse(body) as { account: string; text: string };
    console.log(`text <- ${account}: ${text}`);
    return json(200, await relay.handle(account, text));
  }
  json(404, { error: "not found" });
});
server.listen(port, "127.0.0.1", () => console.log(`device relay (dev) on http://127.0.0.1:${port}`));
