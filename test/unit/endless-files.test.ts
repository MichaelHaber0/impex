// Files that never end (E-1767). On 2026-12-23 at 1:02 AM the server's memory limit ended IMPEX in the middle of a quiet
// job. Every tool that looks into files asked the system for a file's size first and then read the file whole. A file
// under /proc reports 0 bytes whatever it holds, and /proc/<pid>/pagemap holds hundreds of gigabytes: a search for words
// on the whole computer opened it and read until the process was gone. Linux only, with the real files; the search runs
// in a process of its own that is ended at 450 MB, so that a relapse cannot take the test run along.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findFilesIn, pcTools } from "../../src/tools/builtin/pc.ts";
import { codeTools, walk } from "../../src/tools/builtin/code.ts";
import { headsUpText } from "../../src/automations/index.ts";
import { htmlFindings } from "../../src/brain/deliverables.ts";
import { summarizeRows } from "../../src/observer/presets.ts";
import { plainText } from "../../src/sitebuilder/images.ts";
import { readChecked } from "../../src/shell/opened.ts";
import { underCap } from "./under-cap.ts";

const only = process.platform === "linux" && fs.existsSync("/proc/self/pagemap") ? false : "needs Linux's /proc";
const signal = new AbortController().signal;

const codeTool = (name: string, input: object) => `
  const { codeTools } = await import(src + "tools/builtin/code.ts");
  const tool = codeTools({ workspace: "/tmp", exec: async () => ({ stdout: "", stderr: "", code: 0 }) }).find((t) => t.name === ${JSON.stringify(name)});
  const r = await tool.run(${JSON.stringify(input)}, { signal: new AbortController().signal, now: Date.now, fetch }).catch((e) => e.message);
  console.log(typeof r === "string" ? r : r.text);`;

test("E-1767: find_files looks for words past a system file that never ends", { skip: only }, async () => {
  const r = await underCap(`
    const { findFilesIn } = await import(src + "tools/builtin/pc.ts");
    console.log(await findFilesIn("/proc/self", { contains: "no such words anywhere", max: 5, signal: new AbortController().signal, now: Date.now }));`);
  assert.equal(r.end, "exit 0", r.out);
  assert.match(r.out, /^Nothing found in \/proc\/self\./);
});

test("E-1767: code_search, code_outline and read_code give up on a file that never ends", { skip: only }, async () => {
  const search = await underCap(codeTool("code_search", { path: "/proc/self", pattern: "no such words anywhere" }));
  assert.equal(search.end, "exit 0", search.out);
  assert.match(search.out, /No match for/);
  const outline = await underCap(codeTool("code_outline", { path: "/proc/self/pagemap" }));
  assert.equal(outline.end, "exit 0", outline.out);
  assert.match(outline.out, /binary or too large/);
  const read = await underCap(codeTool("read_code", { path: "/proc/self/pagemap" }));
  assert.equal(read.end, "exit 0", read.out);
  assert.match(read.out, /binary, larger than/);
});

test("E-1767: a file that is read whole, as the table reader does, may hold only a little more than it says", { skip: only }, async () => {
  const table = await underCap(`
    const { loadTable } = await import(src + "tools/builtin/data.ts");
    try { loadTable("/proc/self/pagemap"); } catch (e) { console.log("refused:", e.message); }`);
  assert.equal(table.end, "exit 0", table.out);
  assert.match(table.out, /^refused: \/proc\/self\/pagemap holds far more than it says/);
  // One that is being written grows a little while it is read: that is no reason to refuse it.
  assert.ok(readChecked("/proc/self/maps", "utf8").length > 500);
});

test("E-1767: judging a command never reads a script that does not end", { skip: only }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-script-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.symlinkSync("/proc/self/pagemap", path.join(dir, "run.sh"));
  const r = await underCap(`
    const { commandIsThirdParty, setOwnPlaces } = await import(src + "tools/builtin/trust.ts");
    setOwnPlaces([${JSON.stringify(dir)}]); // the system's temporary folder is a stranger's place otherwise, and is not read
    console.log(commandIsThirdParty("bash run.sh", ${JSON.stringify(dir)}));`);
  assert.equal(r.end, "exit 0", r.out);
  assert.match(r.out, /^true/); // a script that cannot be read counts as somebody else's
});

test("E-1961: a downloaded project, an unpacked archive and a file named in an answer may be links to a file that never ends", { skip: only }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-links-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const project = path.join(dir, "workspace", "repos", "x");
  fs.mkdirSync(path.join(project, "skills", "y"), { recursive: true });
  for (const name of ["AGENTS.md", "package.json", "skills/y/SKILL.md", "../../notes.txt", "../../report.pdf"]) fs.symlinkSync("/proc/self/pagemap", path.join(project, name));
  const at = JSON.stringify(path.join(dir, "workspace", "report.pdf"));
  const readers: Record<string, string> = {
    "the project's instructions": `const m = await import(src + "tools/builtin/project-instructions.ts"); m.createInstructionsTracker().take("s", ${JSON.stringify(project)});`,
    "its package.json": `const m = await import(src + "tools/builtin/code.ts"); m.checkCommand(${JSON.stringify(project)}, "test", undefined, undefined, "linux");`,
    "its package.json, for the checks of a product": `const m = await import(src + "maintenance/checks.ts"); try { m.fenceArgv(["npm", "test"], ${JSON.stringify(project)}); } catch { }`,
    "a skill in it": `const m = await import(src + "tools/builtin/library.ts"); await m.libraryTools({ reposDir: ${JSON.stringify(path.dirname(project))}, dataDir: ${JSON.stringify(dir)} }).find((t) => t.name === "search_skills").run({ query: "any" }, {});`,
    "the daily health check": `const m = await import(src + "automations/health.ts"); m.findLeakedKeys([${JSON.stringify(path.join(dir, "workspace"))}]);`,
    "the check of a goal": `const m = await import(src + "goals/acceptance.ts"); m.diskReaders([]).read(${at});`,
    "Telegram": `const m = await import(src + "telegram/bot.ts"); await m.createTelegramApi("1:x", async () => Response.json({ ok: true })).sendFile(1, ${at}).catch(() => {});`,
    "iMessage": `const m = await import(src + "../test/unit/photon-kit.ts"); const { app, channel, paths } = m.setup({ after() {} }, []); await channel.kick(); await channel.idle(); await app.notifier.deliver("Ready.", { files: [${at}] }); process.exit(paths.some((p) => p.endsWith("/attachments")) ? 1 : 0);`,
    "WhatsApp": `const m = await import(src + "whatsapp/whatsapp.ts"); await m.createWhatsAppApi({ token: "x", phoneNumberId: "1", version: "v1", fetch: async () => Response.json({ id: "1" }) }).sendFile("1", ${at}).catch(() => {});`,
  };
  const ends = await Promise.all(Object.entries(readers).map(async ([name, code]) => `${name}: ${(await underCap(code)).end}`));
  assert.deepEqual(ends, Object.keys(readers).map((name) => `${name}: exit 0`));
});

test("E-1961: the start of a downloaded project's README is shown, whatever it holds", { skip: only }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-readme-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "pipe" });
  const project = (name: string, make: (readme: string) => void) => {
    const origin = path.join(dir, `${name}-origin`);
    fs.mkdirSync(origin);
    git(origin, "init", "-q");
    make(path.join(origin, "README.md"));
    git(origin, "add", "-A");
    git(origin, "commit", "-qm", "x");
    git(dir, "clone", "-q", origin, path.join(dir, "repos", name));
    return underCap(`
      const { githubTools } = await import(src + "tools/builtin/github.ts");
      const tool = githubTools({ reposDir: ${JSON.stringify(path.join(dir, "repos"))} }).find((t) => t.name === "install_repo");
      console.log((await tool.run({ repo: "acme/${name}", install: false }, { signal: new AbortController().signal, fetch })).text);`, 10);
  };
  const plain = await project("plain", (f) => fs.writeFileSync(f, '<p align="center"><img src="logo.png"></p>\n# Plain\nIt is 3 < 4 and 5 > 4.\n'));
  assert.equal(plain.end, "exit 0", plain.out);
  assert.match(plain.out, /README \(start\):\n\n# Plain\n/);
  const endless = await project("endless", (f) => fs.symlinkSync("/proc/self/pagemap", f));
  assert.equal(endless.end, "exit 0", endless.out);
  // Taking the tags out looked for a ">" from every "<" to the end of the text: half a minute for 200,000 of them.
  const signs = await project("signs", (f) => fs.writeFileSync(f, "<".repeat(200_000)));
  assert.equal(signs.end, "exit 0", signs.out);
});

test("E-1962: a pipe that nobody writes to holds nothing up, and read_file shows what a system file holds", { skip: only }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-pipe-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pipe = path.join(dir, "notes.txt");
  execFileSync("mkfifo", [pipe]);
  const pc = (name: string, input: object) => `
    const { pcTools } = await import(src + "tools/builtin/pc.ts");
    const tool = pcTools({ workspace: ${JSON.stringify(dir)}, exec: async () => ({ stdout: "", stderr: "", code: 0 }) }).find((t) => t.name === ${JSON.stringify(name)});
    console.log(await tool.run(${JSON.stringify(input)}, { signal: new AbortController().signal, now: Date.now, fetch }).catch((e) => e.message)); // refusing is an answer too`;
  for (const [what, code] of Object.entries({
    read_file: pc("read_file", { path: pipe }),
    find_files: pc("find_files", { folder: dir, contains: "any words" }),
    read_code: codeTool("read_code", { path: pipe }),
    code_search: codeTool("code_search", { path: pipe, pattern: "any words" }),
  })) assert.equal((await underCap(code, 10)).end, "exit 0", what);
  // "No output" is what an empty file says too (GitHub 238).
  for (const code of [pc("read_file", { path: pipe }), codeTool("read_code", { path: pipe })]) assert.match((await underCap(code, 10)).out, /notes\.txt is a named pipe, not a file, so it was not read/);
  const status = await underCap(pc("read_file", { path: "/proc/self/status" })); // reports 0 bytes
  assert.match(status.out, /^Name:\t/);
});

test("E-1963: during a long search everything else goes on, and a stop ends it", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-long-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (let i = 0; i < 400; i++) fs.writeFileSync(path.join(dir, `${i}.txt`), "x");
  // A slow disk: every look at a file takes a millisecond.
  const real = fs.statSync;
  let looked = 0;
  t.mock.method(fs, "statSync", ((...a: Parameters<typeof fs.statSync>) => {
    looked++;
    for (const until = performance.now() + 1; performance.now() < until;);
    return real(...a);
  }) as typeof fs.statSync);
  let others = 0;
  const other = setInterval(() => { others++; }, 1);
  t.after(() => clearInterval(other));
  assert.match(await findFilesIn(dir, { contains: "no such words", max: 5, signal, now: Date.now }), /^Nothing found/);
  assert.ok(looked >= 400, `${looked} of 400 files looked at`);
  assert.ok(others >= 4, `${others} turns for the rest of IMPEX in 0.4 seconds`);
  looked = 0;
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 60);
  await assert.rejects(findFilesIn(dir, { contains: "no such words", max: 5, signal: stop.signal, now: Date.now }), /cancelled/);
  assert.ok(looked < 300, `${looked} of 400 files looked at after the stop`);
});

test("E-1965: looking through source files lets everything else go on, in the files and in the folders, and a stop ends it", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-code-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Apart, so that the turns taken in the folders do not hide that none is taken in the files.
  const files = path.join(dir, "files"), folders = path.join(dir, "folders");
  fs.mkdirSync(files);
  for (let i = 0; i < 400; i++) { fs.mkdirSync(path.join(folders, `d${i}`), { recursive: true }); fs.writeFileSync(path.join(files, `${i}.ts`), "x"); }
  // A slow disk: opening a file or a folder takes a millisecond.
  let looked = 0;
  const slowly = (name: "openSync" | "readdirSync") => {
    const real = fs[name] as (...a: unknown[]) => unknown;
    t.mock.method(fs, name, ((...a: unknown[]) => {
      looked++;
      for (const until = performance.now() + 1; performance.now() < until;);
      return real(...a);
    }) as never);
  };
  slowly("openSync");
  slowly("readdirSync");
  const tools = codeTools({ workspace: dir, exec: async () => ({ stdout: "", stderr: "", code: 0 }) });
  const run = (name: string, input: object, stop = signal) => (async () => String(await tools.find((x) => x.name === name)!.run(input, { signal: stop, now: Date.now, fetch })))();
  let others = 0;
  const other = setInterval(() => { others++; }, 1);
  t.after(() => clearInterval(other));
  for (const [name, input, answer] of [
    ["code_search", { path: files, pattern: "no such words" }, /\(400 files searched\)/], ["code_search", { path: folders, pattern: "no such words" }, /^No match for/],
    ["code_outline", { path: files }, /400 source files/], ["code_outline", { path: folders }, /0 source files/],
  ] as const) {
    const what = `${name} in ${path.basename(input.path)}`;
    looked = others = 0;
    assert.match(await run(name, input), answer);
    assert.ok(looked >= 400, `${what}: ${looked} of 400 looked at`);
    assert.ok(others >= 4, `${what}: ${others} turns for the rest of IMPEX in 0.4 seconds`);
    looked = 0;
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 60);
    await assert.rejects(run(name, input, stop.signal), /cancelled/);
    assert.ok(looked < 300, `${what}: ${looked} of 400 looked at after the stop`);
  }
});

test("E-1965: 200,000 '<' in a text from outside are read in a moment", () => {
  const text = "<".repeat(200_000); // without a ">" after them: from every one the search for it went to the end of the text
  const start = { dateTime: "2026-12-24T18:00:00Z" };
  for (const [what, read] of [
    ["an event in the calendar", () => headsUpText({ id: "1", summary: "Lunch", description: `<b>Bring</b> the plan ${text}`, start } as never, Date.parse("2026-12-24T17:50:00Z"))],
    ["a watched app", () => summarizeRows([{ title: `<b>Essay</b> due ${text}` }], { pick: ["title"] } as never)],
    ["the caption of a picture", () => plainText(`<b>A</b> cat ${text}`)],
    ["a web page", () => htmlFindings(`<body>${text}`).join()],
  ] as const) {
    const since = performance.now();
    assert.ok(read().length > 0);
    assert.ok(performance.now() - since < 1000, `${what}: ${Math.round(performance.now() - since)} ms`);
  }
  assert.equal(plainText("<b>Bold</b> and 2 < 3, <i>so</i> it goes"), "Bold and 2 < 3, so it goes");
});

test("E-1967: a feed made of a million characters of tags that are never closed is read in a moment, by both readers", async () => {
  const many = (s: string) => `${JSON.stringify(s)}.repeat(${Math.floor(1_000_000 / s.length)})`;
  const item = (inside: string) => `"<rss><channel><item><title>a</title>" + ${inside} + "</item></channel></rss>"`;
  const r = await underCap(`
    const news = await import(src + "tools/builtin/world.ts"), watched = await import(src + "observer/feeds.ts");
    const feeds = {
      titles: "<rss><channel><item>" + ${many("<title>")} + "</item></channel></rss>",
      "titles with a blank": ${item(many("<title "))},
      summaries: ${item(many("<description>"))},
      links: "<feed><entry><title>a</title>" + ${many("<link ")} + "</entry></feed>",
      "links with half an address": "<feed><entry><title>a</title>" + ${many("<link href=")} + "</entry></feed>",
      "raw text": ${item(`"<description>" + ${many("<![CDATA[")} + "</description>"`)},
      "coded letters": ${item(`"<description>" + ${many("&#65;")} + "</description>"`)},
    };
    for (const [what, xml] of Object.entries(feeds)) for (const [name, read] of [["news", () => news.parseFeed(xml, 40)], ["watched", () => watched.parseFeed(xml)]]) {
      const since = performance.now(), items = read();
      console.log(what + "|" + name + "|" + items.length + "|" + Math.round(performance.now() - since));
    }`, 25);
  assert.equal(r.end, "exit 0", r.out);
  const lines = r.out.trim().split("\n").map((l) => l.split("|"));
  assert.equal(lines.length, 14);
  for (const [what, name, , ms] of lines) assert.ok(Number(ms) < 2000, `${what}, ${name}: ${ms} ms`);
});

test("E-1969: a shop's robots.txt with many * is matched part by part, and still says what it says", async () => {
  // In a process of its own: matched as an expression, the first rule never came to an end, and no clock reaches it.
  const r = await underCap(`
    const { siteChecker } = await import(src + "business-os/site-check.ts");
    /** Is this page asked for, with these rules? The home page is read first. */
    const asks = async (rules, at) => {
      const asked = [];
      const get = async (url) => { asked.push(url.pathname + url.search); return { status: 200, text: url.pathname === "/robots.txt" ? rules : "<html>a shop</html>" }; };
      await siteChecker(get)("https://shop.example.com" + at, { market: "Newark, NJ", category: "bedding" });
      return asked.includes(at);
    };
    // The same answers as the expression gave, for every short rule.
    const wrong = [];
    for (const rule of ["/a", "/a$", "/a*b", "/a*b$", "/*b", "/*b$", "/*a*b*", "/a*$", "/a.b", "/ab*b", "/*/a", "/**b$", "/a+b", "/b*a*$", "/c", "a", "*"]) {
      const end = rule.endsWith("$"), re = new RegExp("^" + (end ? rule.slice(0, -1) : rule).split("*").map((p) => p.replace(/[.+]/g, "[$&]")).join(".*") + (end ? "$" : ""));
      for (const at of ["/a", "/ab", "/aab", "/a.b", "/a/b", "/b/a/ab", "/abab", "/a+b"]) if (await asks("Disallow: " + rule, at) === re.test(at)) wrong.push(rule + " for " + at);
    }
    console.log("wrong: " + wrong.join(", "));
    console.log(await asks("User-agent: *\\nDisallow: /" + "*a".repeat(40) + "b", "/" + "a".repeat(60)), await asks("Disallow: /" + "*a".repeat(40) + "$", "/" + "a".repeat(60)));`, 20);
  assert.equal(r.end, "exit 0", r.out);
  assert.equal(r.out.trim(), "wrong: \ntrue false");
});

test("E-1969: a shop's own page cannot hold IMPEX up either: 800,000 characters of blanks, letters or tags are read in a moment", async () => {
  const r = await underCap(`
    const { siteChecker } = await import(src + "business-os/site-check.ts");
    const shop = '<title>Good Sheets</title><p>Bed sheets. 12 Main Street, Newark, NJ 07102</p><a href="/contact-us">Contact</a><a href="mailto:hello@shop.example.org">Mail</a><p>Open from Monday to Friday, nine to five, closed on all holidays.</p>';
    const read = async (html) => JSON.stringify(await siteChecker(async (url) => url.pathname === "/robots.txt" ? { status: 404, text: "" } : { status: 200, text: html })("https://shop.example.org/", { market: "Newark, NJ", category: "bedding", term: "sheets" }));
    const plain = await read(shop);
    for (const [what, atom, before = ""] of [["blanks", " "], ["letters", "a"], ["letters and dots", "a."], ["titles", "<title "], ["whole titles", "<title>"], ["tags about the page", "<meta "], ["names of the page", 'property="og:site_name" ', "<meta "], ["contact links", "contact", 'href="'], ["addresses in the tags", 0]]) {
      const lots = atom === 0 ? "<i " + Array.from({ length: 50_000 }, (_, i) => "x=" + i.toString(36) + "@b.co ").join("") + ">" : before + atom.repeat(800_000 / atom.length);
      const since = performance.now(), same = await read(shop + "<p>" + lots) === plain;
      await read(lots);
      console.log(what + "|" + same + "|" + Math.round(performance.now() - since));
    }
    console.log(plain);`, 25);
  assert.equal(r.end, "exit 0", r.out);
  const lines = r.out.trim().split("\n"), found = JSON.parse(lines.pop()!);
  assert.deepEqual([found.name, found.email, found.city], ["Good Sheets", "hello@shop.example.org", "Newark"]);
  assert.equal(lines.length, 9);
  for (const [what, same, ms] of lines.map((l) => l.split("|"))) assert.ok(same === "true" && Number(ms) < 3000, `${what}: ${same}, ${ms} ms`);
});

test("E-2041: a page, feed or file from elsewhere that is sent without end is read up to a limit", async () => {
  const endless = `
    let sent = 0;
    const page = (start) => async () => { let first = true; return new Response(new ReadableStream({ pull(c) { c.enqueue(new TextEncoder().encode(first ? start : "x".repeat(1_000_000))); first = false; if (++sent > 3000) c.close(); } }), { headers: { "content-type": "text/html" } }); };
    const signal = new AbortController().signal;
    const { checkTrigger } = await import(src + "scheduler/triggers.ts");
    const { worldTools } = await import(src + "tools/builtin/world.ts");
    const { githubTools } = await import(src + "tools/builtin/github.ts"), { driveTools } = await import(src + "tools/builtin/extras.ts");
    const ask = (tools, name, input, fetch) => tools.find((t) => t.name === name).run(input, { fetch, signal, now: Date.now });
    const feed = "<rss><channel><item><title>New</title></item><item><title>";`;
  for (const [what, code, answer] of [
    ["a watched page", 'console.log((await checkTrigger({ kind: "web", url: "https://news.example.com/" }, {}, { fetch: page("<html><p>Hello</p>"), signal })).state.text.slice(0, 5));', /^Hello/],
    ["a watched feed", 'console.log((await checkTrigger({ kind: "feed", url: "https://news.example.com/" }, {}, { fetch: page(feed), signal })).state.seen);', /New/],
    ["read_feed", 'console.log((await ask(worldTools(), "read_feed", { url: "https://news.example.com/" }, page(feed))).text);', /New/],
    ["a file on GitHub", 'console.log((await ask(githubTools({ reposDir: "/nowhere" }), "github_read", { repo: "acme/tool", path: "big.txt" }, page("Hello"))).slice(0, 90));', /^acme\/tool\/big\.txt \(more than 2 MB\):\nHello/],
    ["a file in Google Drive", 'const big = page("Hello"), drive = async (url) => url.includes("fields=") ? Response.json({ name: "big.txt", mimeType: "text/plain" }) : big(); console.log((await ask(driveTools(async () => "t", { fetch: drive }), "drive_read", { id: "abc12" })).replace(/x{2,}/, "x"));', /^big\.txt\nHellox\n\[truncated\]/],
  ] as const) {
    const r = await underCap(`${endless}\n${code}\nprocess.exit(sent > 100 ? 1 : 0);`, 20, ["--max-old-space-size=300"]);
    assert.equal(r.end, "exit 0", `${what}: ${r.out.slice(0, 300)}`);
    assert.match(r.out, answer, what);
  }
});

test("E-1966: a search pattern that never comes to an end is turned down, and IMPEX goes on", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-endless-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const long = `${"a".repeat(120)}.ts`;
  fs.writeFileSync(path.join(dir, long), `const x = "${"a".repeat(40)}!";\n`);
  fs.writeFileSync(path.join(dir, "b.ts"), "let one = 1;\nlet two = 2;\nlet three = 3;\n");
  const r = await underCap(`
    const { codeTools } = await import(src + "tools/builtin/code.ts");
    const { findFilesIn } = await import(src + "tools/builtin/pc.ts");
    const signal = new AbortController().signal;
    const search = codeTools({ workspace: "/tmp", exec: async () => ({ stdout: "", stderr: "", code: 0 }) }).find((x) => x.name === "code_search");
    const ask = async (what, input) => { const r = await search.run({ path: ${JSON.stringify(dir)}, ...input }, { signal, now: Date.now, fetch }).catch((e) => e.name + ": " + e.message); console.log(what, (r.text ?? r).replace(/\\n/g, " / ")); };
    await ask("A", { pattern: "(a+)+$" });
    await ask("B", { pattern: "(\\\\w+\\\\s*)*;;" });
    await ask("G", { pattern: "(a|a)".repeat(36) + "b" });
    await ask("H", { pattern: "a?".repeat(60) + "a".repeat(60) + "b" });
    await ask("I", { pattern: "[*+?{|]{2}|" + "\\\\?".repeat(40) });
    await ask("J", { pattern: "(a|)".repeat(60) + "a".repeat(20) });
    await ask("K", { pattern: "(?:[^a]|[ab]|\\\\s|\\\\w|\\\\d|\\\\S|.){1,3}".repeat(7) + "a" });
    await ask("L", { pattern: "\\\\b(one|two|three|" + Array.from({ length: 40 }, (_, k) => "w" + k).join("|") + ")\\\\b\\\\s*=" });
    await ask("M", { pattern: "^(export\\\\s+)?(default\\\\s+)?(async\\\\s+)?(function|class|const|let|var|type|enum)\\\\s+(\\\\w+)\\\\s*(<[^>]*>)?\\\\s*(=|\\\\(|\\\\{)\\\\s*(\\\\d+);?$" });
    await ask("N", { pattern: "(" + "(\\\\b|)".repeat(8) + "\\\\w){3}aa" });
    await ask("C", { pattern: "x", glob: "*a*a*a*a*a*a*a*a*a*a*b" });
    await ask("O", { pattern: "x", glob: "{,}".repeat(39) + "a" });
    await ask("P", { pattern: "let", glob: "**/*.{test,spec,b}.{ts,tsx,js,jsx}" });
    await ask("D", { pattern: "let \\\\w+ =", glob: "*.ts" });
    await ask("E", { pattern: "let \\\\w+ =", max_results: 2, files_only: true });
    console.log("F", await findFilesIn(${JSON.stringify(dir)}, { name: "*a*a*a*a*a*a*a*a*a*a*b", max: 5, signal, now: Date.now }));`, 45); // nine of them end after a second each
  assert.equal(r.end, "exit 0", r.out);
  assert.match(r.out, /^A NotAttempted: This pattern, here in a+\.ts, would not come to an end/m);
  assert.match(r.out, /^B NotAttempted: This pattern, here in a+\.ts, would not come to an end/m);
  assert.match(r.out, /^G NotAttempted: This pattern, here in a+\.ts, would not come to an end/m, "choices in a row, without a repeat");
  assert.match(r.out, /^H NotAttempted: This pattern would not come to an end/m, "too long to translate");
  assert.match(r.out, /^I No match for /m, "signs that are looked for themselves are no repeats");
  assert.match(r.out, /^J NotAttempted: This pattern would not come to an end/m, "too long to translate, without a repeat");
  assert.match(r.out, /^K NotAttempted: This pattern would not come to an end/m, "too long to translate, with few repeats");
  assert.match(r.out, /^L 3 matches in 1 file /m, "a long list of words is found as ever");
  assert.match(r.out, /^M 3 matches in 1 file /m, "so is a pattern with many ordinary parts");
  assert.match(r.out, /^N NotAttempted: This pattern would not come to an end/m, "too long to translate, with nine signs in 49 characters");
  assert.match(r.out, /^C NotAttempted: This glob \(.*b\) would not come to an end/m);
  assert.match(r.out, /^O NotAttempted: This glob \(.*a\) would not come to an end/m, "a glob can be too long to translate as well");
  assert.match(r.out, /^P No match for /m, "an ordinary glob with many endings is no such thing");
  assert.match(r.out, /^D 3 matches in 1 file under .*b\.ts:1: let one = 1; \/ b\.ts:2: let two = 2; \/ b\.ts:3: let three = 3;$/m);
  assert.match(r.out, /^E 2\+ matches in 1 file under .*b\.ts \(2\) \/ \[More matches exist/m);
  assert.match(r.out, /^F Nothing found in /m);
});

test("E-1966: a file name with * is matched as before, without trying every way to divide it", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-names-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const names: string[] = [];
  for (let n = 0; n < 120; n++) names.push([..."abcdefg"].slice(0, 1 + (n % 7)).map((_, k) => "ab."[(n * 7 + k * (n % 11)) % 3]).join("") + "z");
  for (const n of names) fs.writeFileSync(path.join(dir, n), "");
  const there = [...new Set(names)];
  const patterns = ["*", "**", "a*", "*z", "*a*", "a*z", "*ab*b*z", "a*a*a*z", "*.*", "b*.z", "*A*Z", "ab*ab*z", "z*z", "*a*b*a*b*", "a.b*"];
  for (const p of patterns) {
    const re = new RegExp(`^${p.toLowerCase().split("*").map((x) => x.replaceAll(".", "\\.")).join(".*")}$`);
    const found = await findFilesIn(dir, { name: p, max: 1_000, signal, now: Date.now });
    assert.deepEqual(there.filter((n) => new RegExp(`[/\\\\]${n.replaceAll(".", "\\.")}(?: |$)`, "m").test(found)).sort(), there.filter((n) => re.test(n)).sort(), p);
  }
});

test("E-1767: a search of the whole computer leaves out what the system only pretends to have as files", { skip: only }, async (t) => {
  // The root shows only /proc and /sys here, so that the test does not walk through a whole disk.
  const real = fs.readdirSync;
  t.mock.method(fs, "readdirSync", ((dir: string, o: { withFileTypes: true }) => {
    const all = real(dir, o);
    return path.resolve(String(dir)) === "/" ? all.filter((e) => e.name === "proc" || e.name === "sys") : all;
  }) as typeof fs.readdirSync);
  assert.match(await findFilesIn("/", { name: "pagemap", max: 5, signal, now: Date.now }), /^Nothing found in \/\.$/);
  assert.deepEqual(walk("/", { glob: "pagemap" }).files, []);
  // Asked for by name it is still searched.
  assert.match(await findFilesIn("/proc/self", { name: "status", max: 100, signal, now: Date.now }), /\/proc\/self\/status /);
  assert.ok(walk("/proc/self", { glob: "status" }).files.some((f) => f.abs === "/proc/self/status"));
});

test("E-1767: the start of a file is read by what is there, not by the size it reports", async () => {
  const { readStart } = await import("../../src/shared/read-start.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-start-"));
  const file = path.join(dir, "a.txt");
  try {
    for (const [holds, max, gives, more] of [["", 10, "", false], ["abc", 10, "abc", false], ["abcde", 5, "abcde", false], ["abcdef", 5, "abcde", true], ["x".repeat(200_000), 150_000, "x".repeat(150_000), true]] as const) {
      fs.writeFileSync(file, holds);
      const r = readStart(file, max);
      assert.equal(r.data.toString("utf8"), gives);
      assert.equal(r.more, more, `${holds.length} bytes, at most ${max}`);
    }
    assert.throws(() => readStart(path.join(dir, "missing"), 5), /ENOENT/);
    if (only) return;
    const maps = readStart("/proc/self/maps", 100_000); // reports 0 bytes
    assert.ok(maps.data.length > 500, `${maps.data.length} bytes`);
    assert.deepEqual([readStart("/proc/self/pagemap", 70_000).data.length, readStart("/proc/self/pagemap", 70_000).more], [70_000, true]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a name in an old encoding is said to be one, not listed as if it opened and not left out in silence (GitHub 295)", { skip: process.platform !== "linux" }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-odd-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const raw = (name: string) => Buffer.concat([Buffer.from(`${dir}/`), Buffer.from(name, "latin1")]);
  fs.writeFileSync(raw("caf\xe9.txt"), "latin");
  fs.mkdirSync(raw("sub\xff"));
  fs.writeFileSync(path.join(dir, "ok.txt"), "ok");
  fs.writeFileSync(path.join(dir, "really \uFFFD.txt"), "this one opens");
  const tools = pcTools({ workspace: dir, exec: async () => ({ stdout: "", stderr: "", code: 0 }) } as never);
  const run = async (name: string, input: object) => String(await (tools.find((x) => x.name === name)!.run as (i: object, c: object) => Promise<unknown>)(input, { signal: new AbortController().signal, now: Date.now, fetch }).catch((e: Error) => e.message));
  const list = await run("list_dir", { path: dir });
  assert.match(list, /caf\uFFFD\.txt \[the name holds letters in an old encoding/);
  assert.match(list, /sub\uFFFD\/ \[the name holds/);
  assert.match(list, /really \uFFFD\.txt \(14 bytes\)/);
  const found = await run("find_files", { folder: dir, name: "*" });
  assert.match(found, /ok\.txt[\s\S]*\[2 entries were not looked at in [^:]*: the name holds letters/);
  assert.match(await run("find_files", { folder: dir, name: "caf" }), /Nothing[\s\S]*2 entries were not looked at/);
  const read = await run("read_file", { path: path.join(dir, "caf\uFFFD.txt") });
  assert.match(read, /is in .*, but the name holds letters in an old encoding/);
  assert.doesNotMatch(read, /closest names/);
  // A link to nothing is there and does not open either, and its name has nothing to do with it.
  fs.symlinkSync("/nowhere/at-all.txt", path.join(dir, "report.txt"));
  const link = await run("read_file", { path: path.join(dir, "report.txt") });
  assert.match(link, /“report\.txt” in .* is a link, and what it leads to is not there/);
  assert.doesNotMatch(link, /encoding/);
  // Where they are: the folder he searched is not the one that shows them.
  fs.mkdirSync(path.join(dir, "old", "scans"), { recursive: true });
  fs.renameSync(raw("caf\xe9.txt"), Buffer.concat([Buffer.from(`${dir}/old/scans/`), Buffer.from("caf\xe9.txt", "latin1")]));
  fs.rmdirSync(raw("sub\xff"));
  const deep = await run("find_files", { folder: dir, name: "*" });
  assert.ok(deep.includes(`[1 entry was not looked at in ${path.join(dir, "old", "scans")}: `), deep);
});
