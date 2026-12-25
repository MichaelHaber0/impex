// Hold made-up conversations with the public iMessage line on live free models (ADR-0366). See public-line-world.ts for
// what is real and what is a stand-in. Costs nothing; open endpoints may keep what they are sent, so invented people only.
//   node scripts/talk-public-line.ts --serve 7790 --models kilo/…,kilo/…   a pretend phone to type on, one JSON POST a step:
//   --ear "<command>": writes voice notes down for real (one file path a line in, one line of text out); without it the words given are used.
//     /signup {who}  /say {who,text}  /send {who,text} (no waiting)  /voice {who,file,words}  /file {who,file,type}  /later {minutes}  /look {who}  /fail {status,for}  /state
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { openWorld, type Bubble, type ModelCall, type World } from "./public-line-world.ts";

const args = process.argv.slice(2);
const value = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };

const show = (b: Bubble) => `  IMPEX${b.replyTo ? " (reply)" : ""}: ${b.text.replace(/\n/g, "\n         ")}`;
const trace = (c: ModelCall) => `    · ${c.model} ${(c.ms / 1000).toFixed(1)} s, ${c.offered} tools offered${c.error ? `, ERROR ${c.error.slice(0, 160)}` : c.tools.length ? ` -> ${c.tools.join(" | ").slice(0, 700)}` : " -> answer"}`;

/** A local speech model: a command that reads one file path a line and prints one line of text for each. */
function ear(command: string) {
  const child = spawn(command, { shell: true, stdio: ["pipe", "pipe", "ignore"] }), waiting: ((text: string) => void)[] = [];
  createInterface({ input: child.stdout }).on("line", (text) => waiting.shift()?.(text));
  process.once("exit", () => child.kill());
  return async (audio: Buffer, mime: string): Promise<string> => {
    const dir = mkdtempSync(join(tmpdir(), "impex-ear-")), file = join(dir, `note.${mime.split("/")[1]!.replace(/^x-/, "")}`);
    writeFileSync(file, audio);
    try { return await new Promise<string>((resolve) => { waiting.push(resolve); child.stdin.write(`${file}\n`); }); } finally { rmSync(dir, { recursive: true, force: true }); }
  };
}

export async function step(w: World, who: string, act: () => Promise<unknown>, o: Parameters<World["replies"]>[1] = {}): Promise<{ bubbles: Bubble[]; calls: ModelCall[]; seconds: number }> {
  const from = w.calls.length, began = Date.now();
  await act();
  const bubbles = await w.replies(who, o);
  return { bubbles, calls: w.calls.slice(from), seconds: Math.round(((bubbles.at(-1)?.at ?? Date.now()) - began) / 100) / 10 };
}

if (value("serve")) {
  const w = await openWorld({ models: (value("models") ?? "").split(",").filter(Boolean), ...(value("requests") ? { perPerson: { requests: Number(value("requests")), tokens: 1e9 } } : {}), ...(value("ear") ? { speech: ear(value("ear")!) } : {}) });
  createServer(async (req, res) => {
    const raw: Buffer[] = [];
    for await (const c of req) raw.push(c as Buffer);
    const b = JSON.parse(Buffer.concat(raw).toString("utf8") || "{}") as { who: string; text?: string; file?: string; type?: string; words?: string; minutes?: number; status?: number; for?: number; maxMs?: number; atLeast?: number; quietMs?: number };
    const at = req.url!.slice(1), wait = { ...(b.maxMs ? { maxMs: b.maxMs } : {}), ...(b.atLeast !== undefined ? { atLeast: b.atLeast } : {}), ...(b.quietMs ? { quietMs: b.quietMs } : {}) };
    const out = (r: Awaited<ReturnType<typeof step>>, said = "") => res.end(`${said}${r.bubbles.map(show).join("\n")}\n${r.calls.map(trace).join("\n")}\n    (${r.seconds} s)\n`);
    try {
      if (at === "signup") { let phrase = ""; const r = await step(w, b.who, async () => { phrase = await w.signUp(b.who); }, { quietMs: 5000, ...wait }); out(r, `  ${b.who}: ${phrase}\n`); }
      else if (at === "say") out(await step(w, b.who, () => w.say(b.who, b.text!), wait));
      else if (at === "send") { await w.say(b.who, b.text!); res.end("sent\n"); }
      else if (at === "voice" || at === "file") out(await step(w, b.who, () => w.sendFile(b.who, { name: basename(b.file!), type: b.type ?? "audio/x-caf", bytes: readFileSync(b.file!) }, at === "voice" ? b.words ?? "" : undefined), wait));
      else if (at === "look") out(await step(w, b.who, async () => {}, { atLeast: 0, ...wait }));
      else if (at === "later") { w.later((b.minutes ?? 0) * 60_000); out(await step(w, b.who, async () => {}, { maxMs: 15_000, ...wait })); }
      else if (at === "fail") { let left = b.for ?? 1e9; w.rules.fail = b.status ? () => left-- > 0 ? { status: b.status!, message: b.status === 429 ? "rate limit" : "provider", ...(b.status === 429 ? { retryAfterMs: 3_600_000 } : {}) } : undefined : undefined; res.end("ok\n"); }
      else if (at === "state") res.end(`${JSON.stringify({ stats: w.line.imessageOs.stats(), seats: w.line.imessage.counts(), wishes: w.wishes, events: w.events.slice(-30), clock: new Date(w.now()).toISOString() }, null, 1)}\n`);
      else res.end("unknown\n");
    } catch (e) { res.end(`ERROR ${e instanceof Error ? e.stack : String(e)}\n`); }
  }).listen(Number(value("serve")), "127.0.0.1", () => console.log("ready"));
}
