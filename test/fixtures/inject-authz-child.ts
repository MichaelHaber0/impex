// A child process for the standing-authorization kill test (ADR-0244, test/unit/authz.test.ts): it grants a send
// authorization with a use limit, then uses it one call at a time, printing "used N" only after the use is written to the
// disk. The parent kills it with SIGKILL at a random moment and reopens the folder.
//   node test/fixtures/inject-authz-child.ts <dir>
import { createStandingStore } from "../../src/authz/store.ts";

const [dir] = process.argv.slice(2) as [string];
const store = createStandingStore({ dataDir: dir, warn: () => {} });
const existing = store.list()[0];
const a = existing ?? store.grant({ scope: "send_communications", said: "you may send the follow-ups", mission: "g_one", total: 400, perDay: 400 });
process.stdout.write("ready\n");
let n = a.used;
for (;;) {
  const m = store.match({ tool: "email_send", input: { to: "a@b.co", subject: "s", body: "b" }, risk: "consequential" }, { mission: "g_one" });
  if (!m) { process.stdout.write("spent\n"); process.exit(0); }
  store.consume(m.id, "email_send");
  n += 1;
  process.stdout.write(`used ${n}\n`);
}
