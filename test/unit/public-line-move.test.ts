// deploy/public-line/: moving the public iMessage line to a release and back, on a made-up server (a folder, with stand-ins for
// systemctl, journalctl and sleep). Real people use that line, so the scripts must finish or go back by themselves.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

const SCRIPTS = join(import.meta.dirname, "../../deploy/public-line"), OLD = "8815500c", NEW = "1f70e5be";
const LINE = "impex-imessage-pilot.service", BROKER = "impex-pilot-broker.service";
const skip = process.platform !== "linux" && "the server is Linux";

const SYSTEMCTL = `#!/bin/bash
R=$MOVE_ROOT; units() { for a in "$@"; do case $a in *.service) echo "$a";; esac; done; }
folder() { sed -n 's/^WorkingDirectory=//p' "$(ls "$R/etc/systemd/system/$1.d/"*release* | LC_ALL=C sort | tail -1)"; }
start() { d=$(folder "$1"); echo "start $1 $(basename "$d")" >>"$R/calls"
  case " $BROKEN " in *" $(basename "$d") "*) return;; esac
  (exec -a "node $d/src/index.ts" /usr/bin/sleep 300) >/dev/null 2>&1 & echo $! >"$R/pid.$1"
  [ "$1" = ${LINE} ] || return; [ "$DEAF" = "$(basename "$d")" ] || echo "Public IMPEX listening on loopback port 1." >"$R/journal"
  case "$d" in *${NEW}) [ -z "$LOSES" ] || "$MOVE_NODE" -e 'new (require("node:sqlite").DatabaseSync)(process.argv[1]).exec("DELETE FROM messages WHERE rowid = 1")' "$R/var/lib/line/accounts.sqlite";; esac; }
stop() { echo "stop $1" >>"$R/calls"; [ -f "$R/pid.$1" ] && kill "$(cat "$R/pid.$1")"; rm -f "$R/pid.$1"; [ "$1" != ${LINE} ] || : >"$R/journal"; }
case $1 in
  show) case "$*" in *StateDirectory*) case "$*" in *${BROKER}*) echo broker;; *) echo line;; esac;; *) cat "$R/pid.$(units "$@")" 2>/dev/null || echo 0;; esac;;
  is-active) for u in $(units "$@"); do kill -0 "$(cat "$R/pid.$u" 2>/dev/null || echo x)" 2>/dev/null || exit 3; done;;
  start) start "$(units "$@")";; stop) stop "$(units "$@")";; restart) stop "$(units "$@")"; start "$(units "$@")";;
esac
true
`;

function server(env: Record<string, string> = {}, talking = false) {
  const root = mkdtempSync(join(tmpdir(), "impex-move-")), at = (...p: string[]) => join(root, ...p);
  for (const d of ["bin", "var/lib/line", "var/lib/broker", "home/ubuntu/impex-backups", "opt", `etc/systemd/system/${LINE}.d`, `etc/systemd/system/${BROKER}.d`, "release/src", "release/deploy"]) mkdirSync(at(d), { recursive: true });
  for (const [name, text] of [["systemctl", SYSTEMCTL], ["journalctl", '#!/bin/bash\ncat "$MOVE_ROOT/journal"\n'], ["sleep", "#!/bin/bash\nexec /usr/bin/sleep 0.03\n"]] as const) { writeFileSync(at("bin", name), text); chmodSync(at("bin", name), 0o755); }
  const main = new DatabaseSync(at("var/lib/line/accounts.sqlite")), os = new DatabaseSync(at("var/lib/line/imessage-os.sqlite"));
  main.exec("CREATE TABLE accounts(id); CREATE TABLE conversations(id); CREATE TABLE messages(at INTEGER); CREATE TABLE memories(id); CREATE TABLE jobs(kind, status, run_at INTEGER); CREATE TABLE imessage_lines(state); INSERT INTO accounts VALUES (1); INSERT INTO imessage_lines VALUES ('active')");
  os.exec("CREATE TABLE photon_inbox(id); CREATE TABLE photon_outbox(state); INSERT INTO photon_outbox VALUES ('delivered')");
  for (const ago of [9e6, talking ? -1e8 : 8e6]) main.prepare("INSERT INTO messages VALUES (?)").run(Date.now() - ago);
  main.close(); os.close();
  const billing = new DatabaseSync(at("var/lib/broker/billing.sqlite")); billing.exec("PRAGMA journal_mode = WAL; CREATE TABLE used(n); INSERT INTO used VALUES (7)"); billing.close();
  writeFileSync(at("var/lib/line/accounts.sqlite.billing"), "x"); writeFileSync(at("journal"), "");
  writeFileSync(at("release/src/index.ts"), "// new"); writeFileSync(at("release/package-lock.json"), "{}"); writeFileSync(at("release/deploy/impex-public-memory.conf"), "[Service]\nOOMPolicy=continue\n");
  execFileSync("tar", ["-czf", at("release.tgz"), "-C", at("release"), "."]);
  for (const [unit, kind] of [[LINE, "line"], [BROKER, "broker"]] as const) {
    const was = at(`opt/impex-imessage-${kind}-main-${OLD}`);
    mkdirSync(join(was, "src"), { recursive: true }); mkdirSync(join(was, "node_modules")); writeFileSync(join(was, "package-lock.json"), "{}");
    for (const [n, sha] of [["98", "58890260"], ["99", OLD]]) writeFileSync(at(`etc/systemd/system/${unit}.d/${n}-release-main-${sha}.conf`), `[Service]\nWorkingDirectory=${root}/opt/impex-imessage-${kind}-main-${sha}\n`);
  }
  const vars = { ...env, PATH: `${at("bin")}:${process.env.PATH}`, MOVE_ROOT: root, MOVE_NODE: process.execPath };
  const run = (file: string, ...args: string[]) => spawnSync("bash", [file, ...args], { env: vars, encoding: "utf8", timeout: 60_000 });
  const sys = (...args: string[]) => run(at("bin/systemctl"), ...args);
  const print = execFileSync("bash", ["-c", "find src -type f | LC_ALL=C sort | xargs sha256sum | sha256sum | cut -d' ' -f1"], { cwd: at("release"), encoding: "utf8" }).trim();
  sys("start", LINE); sys("start", BROKER);
  const backup = () => at("home/ubuntu/impex-backups", readdirSync(at("home/ubuntu/impex-backups"))[0] ?? "none");
  return {
    at, run, backup,
    prepare: (mark = print) => run(join(SCRIPTS, "prepare.sh"), OLD, NEW, at("release.tgz"), mark),
    switchOver() { writeFileSync(join(backup(), "media-ok"), ""); const r = run(join(backup(), "switch.sh")); return { code: r.status, result: readFileSync(join(backup(), "result"), "utf8").trim() }; },
    /** What really runs, by unit. */
    runs: () => [LINE, BROKER].map((u) => {
      // A program that was started a moment ago may not have its own name yet (seen on a busy machine, 2026-12-27): it gets half a second for that.
      for (let i = 0; i < 20; i++) {
        let name: string;
        try { name = readFileSync(`/proc/${readFileSync(at(`pid.${u}`), "utf8").trim()}/cmdline`, "utf8"); } catch { return "nothing"; }
        const m = /main-(\w+)/.exec(name);
        if (m) return m[1];
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
      }
      return "nothing";
    }),
    calls: () => readFileSync(at("calls"), "utf8").trim().split("\n"),
    end() { sys("stop", LINE); sys("stop", BROKER); rmSync(root, { recursive: true, force: true }); },
  };
}
const moved = (s: ReturnType<typeof server>) => { const p = s.prepare(); assert.equal(p.status, 0, p.stdout + p.stderr); return s.switchOver(); };

test("the line and its broker move to the release, the broker first, and back, the line first", { skip }, () => {
  const s = server();
  try {
    assert.equal(s.prepare().status, 0);
    assert.deepEqual(s.runs(), [OLD, OLD], "preparing changes nothing that runs");
    assert.equal(s.run(join(s.backup(), "switch.sh")).status, 1, "not before the try with voice notes and files");
    assert.deepEqual(s.switchOver(), { code: 0, result: `done: line and broker run ${NEW}` });
    assert.deepEqual(s.runs(), [NEW, NEW]);
    assert.deepEqual(readdirSync(join(s.backup(), "data")).sort(), ["accounts.sqlite", "accounts.sqlite.billing", "imessage-os.sqlite"]);
    const kept = new DatabaseSync(join(s.backup(), "broker.sqlite")); assert.equal(kept.prepare("SELECT n FROM used").get()!.n, 7); kept.close();
    assert.ok(existsSync(s.at(`etc/systemd/system/${LINE}.d/90-memory.conf`)));
    const order = s.calls().filter((c) => c.includes(NEW));
    assert.match(order[0]!, /broker/); assert.match(order[1]!, /line/);
    const n = s.calls().length;
    s.run(join(s.backup(), "rollback.sh"));
    assert.deepEqual(s.runs(), [OLD, OLD]);
    assert.match(s.calls()[n]!, new RegExp(LINE));
    assert.ok(!existsSync(s.at(`etc/systemd/system/${LINE}.d/90-memory.conf`)));
  } finally { s.end(); }
});

test("a source file that is not the release's stops the preparation", { skip }, () => {
  const s = server();
  try { assert.equal(s.prepare("0".repeat(64)).status, 1); assert.equal(readdirSync(s.at("home/ubuntu/impex-backups")).length, 0); } finally { s.end(); }
});

for (const [what, env, code] of [
  ["the new broker does not stay up", { BROKEN: `impex-imessage-broker-main-${NEW}` }, 3],
  ["the new line does not stay up", { BROKEN: `impex-imessage-line-main-${NEW}` }, 6],
  ["the new line does not listen", { DEAF: `impex-imessage-line-main-${NEW}` }, 6],
  ["a message is missing afterwards", { LOSES: "1" }, 6],
] as [string, Record<string, string>, number][]) test(`it goes back by itself: ${what}`, { skip }, () => {
  const s = server(env);
  try { assert.equal(moved(s).code, code); assert.deepEqual(s.runs(), [OLD, OLD]); } finally { s.end(); }
});

test("nothing is touched when the broker's database cannot be copied", { skip }, () => {
  const s = server();
  try { rmSync(s.at("var/lib/broker/billing.sqlite")); assert.equal(moved(s).code, 1); assert.deepEqual(s.runs(), [OLD, OLD]); assert.equal(s.calls().length, 2); } finally { s.end(); }
});

test("nothing is touched while somebody is talking", { skip }, () => {
  const s = server({}, true);
  try { assert.equal(moved(s).code, 2); assert.deepEqual(s.runs(), [OLD, OLD]); assert.equal(s.calls().filter((c) => c.startsWith("stop")).length, 0); } finally { s.end(); }
});

test("a second run goes on where a first one stopped half way", { skip }, () => {
  const s = server();
  try {
    s.prepare();
    cpSync(join(s.backup(), "broker-99.conf"), s.at(`etc/systemd/system/${BROKER}.d/99-release-r000000000000-${NEW}.conf`));
    s.run(s.at("bin/systemctl"), "restart", BROKER);
    assert.deepEqual(s.runs(), [OLD, NEW]);
    assert.equal(s.switchOver().code, 0);
    assert.deepEqual(s.runs(), [NEW, NEW]);
    assert.equal(s.calls().filter((c) => c === `stop ${BROKER}`).length, 1, "the broker is not restarted again");
  } finally { s.end(); }
});
