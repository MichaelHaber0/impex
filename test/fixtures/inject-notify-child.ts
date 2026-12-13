// A child process for the notification restart tests (ADR-0240, test/unit/notify-restart.test.ts). The parent kills it with
// SIGKILL at the moment the mode chooses, then starts a second child on the same folder and counts what the phone heard.
//   node test/fixtures/inject-notify-child.ts down <dir>      the phone is unreachable: the message is queued for retry, then this process waits to be killed
//   node test/fixtures/inject-notify-child.ts window <dir>    the phone takes the message and this process dies before it can write that down
//   node test/fixtures/inject-notify-child.ts restart <dir>   a later start: the phone is up; waits until nothing is pending
// The "phone" keeps a ledger by message key, as Photon's outbox does: the same key is never sent twice. Its log has one line per real send.
import fs from "node:fs";
import path from "node:path";
import { createCourier } from "../../src/notify/courier.ts";
import { createInbox } from "../../src/notify/inbox.ts";
import { createNotifier } from "../../src/notify/notifier.ts";
import { createLogger } from "../../src/shared/logger.ts";

const [mode, dir] = process.argv.slice(2) as [string, string];
const say = (s: string) => process.stdout.write(`${s}\n`);
const ledgerFile = path.join(dir, "phone-ledger.json");
const logFile = path.join(dir, "phone.log");
const ledger = (): string[] => { try { return JSON.parse(fs.readFileSync(ledgerFile, "utf8")) as string[]; } catch { return []; } };
const dieHere = () => { fs.writeFileSync(path.join(dir, "killed-here"), "1"); process.kill(process.pid, "SIGKILL"); };

// A restart minutes later: the courier's own clock is advanced so a retry that was waiting out its backoff is due.
const skew = mode === "restart" ? 10 * 60_000 : 0;
const now = () => Date.now() + skew;
const courier = createCourier({ file: path.join(dir, "notify-history.json"), prefsFile: path.join(dir, "notify-prefs.json"), now, warn: () => {} });
const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "error", secrets: [] });
const notifier = createNotifier({ inbox: createInbox(path.join(dir, "inbox.json"), now), logger, courier, now });
notifier.addChannel({
  name: "phone", priority: 10, kind: "push",
  async send(text, o) {
    if (mode === "down") throw new Error("phone unreachable");
    if (o.key && ledger().includes(o.key)) return { state: "accepted" }; // already sent under this key: nothing more happens
    fs.writeFileSync(ledgerFile, JSON.stringify([...ledger(), o.key ?? text]));
    fs.appendFileSync(logFile, `${text}\n`);
    if (mode === "window") dieHere(); // took it, and died before the courier could record that
    return { state: "accepted" };
  },
});

if (mode === "down" || mode === "window") {
  await notifier.notify("I finished building your website. All pages passed testing.", { category: "mission", missionId: "g_site0001", title: "Goal finished: website" });
  say("ack 0");
  if (mode === "window") say("survived");
  await new Promise((r) => setTimeout(r, 60_000)); // waits to be killed
} else {
  const until = Date.now() + 15_000;
  while (Date.now() < until && courier.pending().length) await new Promise((r) => setTimeout(r, 100));
  say(`pending ${courier.pending().length}`);
  courier.stop();
  process.exit(0);
}
