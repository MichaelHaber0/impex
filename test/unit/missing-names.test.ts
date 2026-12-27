// A name he spelled differently, for things that are not people (E-1538): files, folders, apps, connections, notes, skills
// and time zones. The answer names what is there, never "ENOENT", and nothing is deleted or sent on a guess.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { connectionTools } from "../../src/connections/tools.ts";
import { createSkillStore, skillTools } from "../../src/memory/skills.ts";
import { AccountState } from "../../src/public/account-state.ts";
import { timezoneTool } from "../../src/public/clock.ts";
import { nearest } from "../../src/shared/typos.ts";
import { zoneSaid } from "../../src/shared/zones.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { codeTools } from "../../src/tools/builtin/code.ts";
import { dateMath, getDatetime } from "../../src/tools/builtin/datetime.ts";
import { officeTools } from "../../src/tools/builtin/office.ts";
import { notThere, pcTools, powershell, START_APPS, type PcExec } from "../../src/tools/builtin/pc.ts";
import { setOwnPlaces } from "../../src/tools/builtin/trust.ts";

const JULY = Date.parse("2026-07-15T16:00:00Z");
const ctx = () => ({ signal: AbortSignal.timeout(20_000), now: () => JULY, fetch: globalThis.fetch });

function home() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-names-"));
  const docs = path.join(dir, "Documents");
  fs.mkdirSync(path.join(docs, "Taxes"), { recursive: true });
  for (const n of ["report 2026.docx", "notes.txt", "trip-plan.txt", "budget.xlsx", "customers.csv", ".env", "server.pem"]) fs.writeFileSync(path.join(docs, n), "x");
  return { dir, docs };
}

/** Every tool that opens a file or a folder by name; `exec` stands in for the shell and records what it was asked to run. */
function tools(dir: string, reply: (script: string) => { stdout?: string; stderr?: string; code?: number } = () => ({}), platform: NodeJS.Platform = "win32") {
  const scripts: string[] = [];
  const exec: PcExec = async (script) => {
    scripts.push(script);
    const r = reply(script);
    return { stdout: r.stdout ?? "", stderr: r.stderr ?? "", code: r.code ?? 0 };
  };
  const registry = createToolRegistry([
    ...pcTools({ workspace: path.join(dir, "workspace"), shotsDir: path.join(dir, "shots"), exec, now: Date.now, platform }),
    ...officeTools({ exec, platform }),
    ...codeTools({ workspace: path.join(dir, "workspace"), exec, platform }),
  ]);
  const say = async (name: string, input: unknown) => (await registry.execute({ id: "1", name, input }, ctx())).text;
  return { say, scripts, registry };
}

test("a file or folder that is not there is answered with the names closest to it, by every tool that opens one", async () => {
  const { dir, docs } = home();
  const { say, scripts } = tools(dir);
  const at = (n: string) => path.join(docs, n);
  // [tool, input, what the answer names]
  const asked: Array<[string, Record<string, unknown>, RegExp]> = [
    ["read_file", { path: at("note.txt") }, /no file called “note\.txt” in .*Documents\. The closest names there: notes\.txt\./],
    ["read_file", { path: at("trip plan.txt") }, /closest names there: trip-plan\.txt/],
    ["read_file", { path: at("budget.pdf") }, /closest names there: budget\.xlsx/], // the right name, another ending
    ["read_file", { path: path.join(dir, "Documnts", "notes.txt") }, /no folder called “Documnts” in .*\. The closest names there: Documents\./],
    ["list_dir", { path: path.join(dir, "Documnts") }, /no folder called “Documnts”.*closest names there: Documents\./],
    ["find_files", { folder: path.join(dir, "Documnts"), name: "x" }, /no folder called “Documnts”.*closest names there: Documents\./],
    ["read_code", { path: at("note.txt") }, /no file called “note\.txt”.*notes\.txt/],
    ["code_outline", { path: at("note.txt") }, /no file called “note\.txt”.*notes\.txt/],
    ["code_search", { pattern: "x", path: path.join(dir, "Documnts") }, /called “Documnts”.*Documents/],
    ["read_document", { path: at("reprot 2026.docx") }, /no file called “reprot 2026\.docx”.*report 2026\.docx/],
    ["run_checks", { path: path.join(dir, "Documnts") }, /no folder called “Documnts”.*Documents/],
    ["project_memory", { path: path.join(dir, "Documnts") }, /no folder called “Documnts”.*Documents/],
  ];
  for (const [name, input, expected] of asked) {
    const text = await say(name, input);
    assert.match(text, expected, `${name} ${JSON.stringify(input)}`);
    assert.doesNotMatch(text, /ENOENT|EISDIR|spawn /, name);
  }
  assert.deepEqual(scripts, [], "nothing was started for a folder or file that is not there");

  // A folder read as a file says so; a name unlike any says only that it is not there.
  assert.match(await say("read_file", { path: docs }), /Documents is a folder/);
  const none = await say("read_file", { path: at("zebra.txt") });
  assert.match(none, /no file called “zebra\.txt”/);
  assert.doesNotMatch(none, /closest/);
});

test("the closest names leave out secrets and hidden files, and names others gave in a place this tool does not mark", async () => {
  const { dir, docs } = home();
  const { say } = tools(dir);
  for (const n of ["env", ".envv", "servr.pem", "server"]) assert.doesNotMatch(await say("read_file", { path: path.join(docs, n) }), /closest|\.env\b(?!v)|server\.pem/, n);
  // The temporary folder is a place where others' files land: edit_code does not mark what it says as theirs, so it names none.
  const edit = { path: path.join(docs, "note.txt"), old_text: "x", new_text: "y" };
  assert.doesNotMatch(await say("edit_code", edit), /closest/);
  setOwnPlaces([dir]);
  try {
    assert.match(await say("edit_code", edit), /no file called “note\.txt”.*notes\.txt/);
  } finally { setOwnPlaces([]); }
  assert.match(notThere(path.join(docs, "note.txt")).message, /^There is no file called “note\.txt” in .*Documents\.$/);
});

test("find_files names what comes closest when nothing has that name", async () => {
  const { dir } = home();
  const { say } = tools(dir);
  assert.match(await say("find_files", { folder: dir, name: "reprot 2026" }), /^Nothing is called “reprot 2026” in .*\. The closest names: .*Documents.report 2026\.docx/s);
  assert.match(await say("find_files", { folder: dir, name: "trip plan" }), /closest names: .*trip-plan\.txt/s);
  assert.match(await say("find_files", { folder: dir, name: "nothing-like-this" }), /^Nothing found in/);
  assert.match(await say("find_files", { folder: dir, name: "*.pdf" }), /^Nothing found in/);
  assert.match(await say("find_files", { folder: dir, name: "notes", contains: "unicorn" }), /^Nothing found in/);
});

test("open_app opens what the Start menu calls by that name, also misspelled, and says which app it was", async () => {
  const { dir, docs } = home();
  const menu = "Spotify\tSpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify\r\nCalculator\tMicrosoft.WindowsCalculator_8wekyb3d8bbwe!App\r\nWord\tMicrosoft.Office.WINWORD.EXE.15\r\nWordPad\tC:\\wordpad.exe\r\nAdobe Acrobat\tAcrobat\r\nAdobe Acrobat Distiller\tDistiller\r\nMicrosoft Edge\tMSEdge\r\nUninstall Zoomer\tZ\r\nOdd'Name\tX!'; calc; '";
  const missing = (script: string) => (script === START_APPS ? { stdout: menu } : script.includes("shell:AppsFolder") ? {} : { stderr: "This command cannot be run due to the error: The system cannot find the file specified.", code: 1 });
  const { say, scripts } = tools(dir, missing);
  assert.equal(await say("open_app", { target: "spotfy" }), "Opened Spotify.");
  assert.equal(scripts.at(-1), "Start-Process -FilePath 'shell:AppsFolder\\SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify'");
  assert.equal(await say("open_app", { target: "calculator" }), "Opened Calculator.");
  assert.equal(await say("open_app", { target: "word" }), "Opened Word.");
  assert.equal(await say("open_app", { target: "edge" }), "Opened Microsoft Edge."); // the only one with that word
  // The app's own id is quoted like everything else that goes into a script.
  assert.equal(await say("open_app", { target: "oddname" }), "Opened Odd'Name.");
  assert.equal(scripts.at(-1), "Start-Process -FilePath 'shell:AppsFolder\\X!''; calc; '''");
  // Two that fit, or none: the names, and nothing is opened.
  const opened = scripts.length;
  assert.match(await say("open_app", { target: "acrobt" }), /“acrobt” did not open: The system cannot find the file specified\. The Start menu has no app by that name\. The closest there: Adobe Acrobat, Adobe Acrobat Distiller\./);
  assert.match(await say("open_app", { target: "photoshop" }), /“photoshop” did not open: .*no app by that name\.(?! The closest)/);
  assert.match(await say("open_app", { target: "zoomer" }), /did not open/, "an uninstaller is never what he asked for");
  assert.ok(scripts.slice(opened).every((s) => !s.includes("shell:AppsFolder")));
  // A file by its full path is looked for before anything is started, and an address is never looked up in the Start menu.
  const before = scripts.length;
  assert.match(await say("open_app", { target: path.join(docs, "note.txt") }), /no file called “note\.txt”.*/);
  assert.equal(scripts.length, before);
  assert.match(await say("open_app", { target: "https://example.test/x" }), /cannot find the file/);
  assert.equal(scripts.length, before + 1);

  // What Windows opens by itself is opened as before, in one step.
  const plain = tools(dir);
  assert.equal(await plain.say("open_app", { target: "notepad" }), "Opened notepad.");
  assert.equal(plain.scripts.length, 1);
});

test("on Windows the Start menu really answers with names and ids", { skip: process.platform !== "win32" }, async () => {
  const r = await powershell(START_APPS, { signal: AbortSignal.timeout(60_000), timeoutMs: 60_000 });
  assert.equal(r.code, 0, r.stderr);
  const rows = r.stdout.split(/\r?\n/).filter(Boolean);
  assert.ok(rows.length > 3 && rows.every((l) => /^[^\t]+\t[^\t]+$/.test(l)), rows.slice(0, 5).join(" | "));
});

// Opens a window, so only on a test machine of GitHub's, never on Michael's PC.
test("on Windows a misspelled app really opens", { skip: process.platform !== "win32" || !process.env.GITHUB_ACTIONS }, async (t) => {
  const run = async (script: string) => (await powershell(script, { signal: AbortSignal.timeout(60_000), timeoutMs: 60_000 })).stdout.trim();
  const names = (await run(START_APPS)).split(/\r?\n/).map((l) => l.split("\t")[0]!);
  const app = [["Notepad", "Notpad"], ["Character Map", "Caracter Map"], ["WordPad", "WorPad"], ["Calculator", "Calulator"]].find(([name, said]) => nearest(said!, names) === name);
  if (!app) return t.skip(`none of the harmless apps is here: ${names.join(", ")}`);
  const before = new Set((await run("Get-Process | ForEach-Object { $_.Id }")).split(/\s+/));
  const registry = createToolRegistry(pcTools({ workspace: os.tmpdir(), shotsDir: os.tmpdir() }));
  assert.equal((await registry.execute({ id: "1", name: "open_app", input: { target: app[1] } }, { ...ctx(), signal: AbortSignal.timeout(60_000) })).text, `Opened ${app[0]}.`);
  let windows: string[] = [];
  for (const until = Date.now() + 40_000; Date.now() < until && !windows.length; await new Promise((r) => setTimeout(r, 1_000)))
    windows = (await run('Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { "$($_.Id) $($_.ProcessName) $($_.MainWindowTitle)" }')).split(/\r?\n/).filter((l) => l && !before.has(l.split(" ")[0]!));
  t.diagnostic(`${app[1]} opened: ${windows.join(" | ")}`);
  for (const w of windows) await run(`Stop-Process -Id ${Number(w.split(" ")[0])} -Force`);
  assert.ok(windows.length, "a window of its own came up");
});

test("a connection by a misspelled name is checked and named; removing one takes the name he wrote", async () => {
  const names = [{ name: "notion", title: "Notion" }, { name: "google-drive", title: "Google Drive" }];
  const removed: string[] = [];
  const view = (n: string) => ({ ...names.find((c) => c.name === n)!, status: "connected", tools: 3 });
  const registry = createToolRegistry(connectionTools({
    list: () => names.map((c) => view(c.name)),
    get: (n: string) => (names.some((c) => c.name === n) ? view(n) : undefined),
    check: async (n: string) => { if (!names.some((c) => c.name === n)) throw new Error(`No connection named ${n}.`); return view(n); },
    remove: (n: string) => { if (!names.some((c) => c.name === n)) return false; removed.push(n); return true; },
  } as never, {}));
  const say = async (name: string, input: unknown) => (await registry.execute({ id: "1", name, input }, ctx())).text;
  assert.match(await say("check_connection", { name: "Notoin" }), /^- notion \(Notion\): connected/);
  assert.match(await say("check_connection", { name: "google drive" }), /^- google-drive \(Google Drive\)/);
  assert.match(await say("check_connection", { name: "slack" }), /There is no connection called “slack”\. The connections are: Notion, Google Drive\./);
  assert.match(await say("disconnect_service", { name: "Notoin" }), /There is no connection called “Notoin”, so nothing was removed\. The connections are: Notion, Google Drive\./);
  assert.deepEqual(removed, []);
  assert.equal(await say("disconnect_service", { name: "Google Drive" }), "Disconnected Google Drive.");
  assert.deepEqual(removed, ["google-drive"]);
});

test("a skill to delete that is not there: the answer lists the ones there are, and none is deleted", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-skills-"));
  const store = createSkillStore(path.join(dir, "skills.json"));
  store.save("weekly-report", "How the weekly report is made", "1. Open the sheet.\n2. Add the totals.");
  const text = (await createToolRegistry(skillTools(store)).execute({ id: "1", name: "delete_skill", input: { name: "weekly-reprot" } }, ctx())).text;
  assert.match(text, /^Tool delete_skill failed: No skill named weekly-reprot, so nothing was deleted\. Saved skills: weekly-report\./);
  assert.equal(store.list().length, 1);
});

test("a time zone is understood the way people say it, with its summer time", async () => {
  const zone = (s: string) => { const z = zoneSaid(s); return "zone" in z ? z.zone : z.could; };
  // "EST" is Panama to Intl (no summer time) and "BST" is Dhaka.
  for (const s of ["EST", "est", "EDT", "ET", "Eastern", "eastern time", "Eastern Standard Time", "US Eastern", "America/New York", "america/new_york", "New York", "new york city", "NYC"]) assert.equal(zone(s), "America/New_York", s);
  for (const [s, z] of [["CST", "America/Chicago"], ["Central Time", "America/Chicago"], ["MST", "America/Denver"], ["mountain", "America/Denver"], ["PST", "America/Los_Angeles"], ["pacific time", "America/Los_Angeles"], ["BST", "Europe/London"], ["London", "Europe/London"], ["UK", "Europe/London"],
    ["Tokyo", "Asia/Tokyo"], ["Tokio", "Asia/Tokyo"], ["Japan", "Asia/Tokyo"], ["los angles", "America/Los_Angeles"], ["Tel Aviv", "Asia/Tel_Aviv"], ["Israel", "Asia/Jerusalem"], ["Buenos Aires", "America/Buenos_Aires"], ["Indianapolis", "America/Indianapolis"], ["Hawaii", "Pacific/Honolulu"], ["UTC", "UTC"], ["Asia/Kolkata", "Asia/Kolkata"]] as const)
    assert.equal(zone(s) && new Intl.DateTimeFormat("en", { timeZone: String(zone(s)) }).resolvedOptions().timeZone, new Intl.DateTimeFormat("en", { timeZone: z }).resolvedOptions().timeZone, s);
  // Several places share the letters: the caller asks, it does not pick one.
  assert.deepEqual(zone("IST"), ["Asia/Kolkata", "Asia/Jerusalem", "Europe/Dublin"]);
  for (const s of ["Mars/Olympus", "nowhere", "", "+05:00"]) assert.deepEqual(zone(s), [], s);

  assert.match(String(await getDatetime.run({ timezone: "EST" }, ctx())), /Local \(America\/New_York\): .*12:00\n/);
  assert.match(String(await getDatetime.run({ timezone: "Tokio" }, ctx())), /Local \(Asia\/Tokyo\)/);
  await assert.rejects(async () => getDatetime.run({ timezone: "Mars/Olympus" }, ctx()), /Unknown time zone: Mars\/Olympus/);
  await assert.rejects(async () => getDatetime.run({ timezone: "IST" }, ctx()), /Asia\/Kolkata, Asia\/Jerusalem or Europe\/Dublin/);
  assert.match(String(await dateMath.run({ timezone: "Tokio", add_days: 0 }, ctx())), /July 16, 2026/);
});

test("the public line keeps the zone people mean: EST follows summer time, and letters several places share are asked about", async () => {
  const saved: string[] = [];
  const state = { set: (_a: string, _n: string, v: string) => { saved.push(v); } } as unknown as AccountState;
  const tool = timezoneTool({ account: "a", state, tainted: () => false, now: () => JULY });
  assert.match(String(await tool.run({ zone: "EST" }, ctx())), /T12:00:00-04:00/);
  assert.match(String(await tool.run({ zone: "BST" }, ctx())), /T17:00:00\+01:00/);
  assert.deepEqual(saved, ["America/New_York", "Europe/London"]);
  for (const z of ["IST", "GMT", "Etc/GMT+5"]) await assert.rejects(async () => tool.run({ zone: z }, ctx()), /which city/, z);
  await assert.rejects(async () => tool.run({ zone: "nowhere" }, ctx()), /not a time zone name/);
  assert.equal(saved.length, 2);
});
