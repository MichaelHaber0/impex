// What a piece of program code reaches for (E-1644): the network, a library that may use it, another program. trust.ts judges a
// command line by an allow-list, so a script that a command writes and runs in one go has to be judged as strictly, by what it
// names. JavaScript and Python are read here, a shell script is judged as commands, and any other language is not known.
// Nothing here opens a file or runs anything.

export const FETCHES = /(?:^|[\s;|&(`"'])(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|start-bitstransfer|bitsadmin|gh|ssh|scp|sftp|ftp|nc|ncat|telnet|lynx|w3m|aria2c|yt-dlp)(?:\.exe)?(?=\s|$)|\bgit\s+(?:clone|pull|fetch|push|submodule|ls-remote)\b|https?:\/\/|\b(?:WebClient|DownloadString|DownloadFile|HttpClient|urllib|urlopen)\b|requests\.(?:get|post)\(|\bfetch\(/i;

const JS_NETWORK = "https?|http2|net|tls|dgram|dns|got|ky|axios|ws|needle|request|cross-fetch|isomorphic-fetch|puppeteer(?:-core)?|playwright(?:-core)?|nodemailer|imapflow|openai|googleapis|socket\\.io-client";
const PY_NETWORK = "requests|httpx|aiohttp|urllib3?|urllib\\.request|socket|http\\.client|ftplib|smtplib|imaplib|poplib|websockets?|paramiko|selenium|playwright|pycurl|feedparser|mechanize|scrapy|tweepy|praw|yfinance|wikipedia|googleapiclient|gspread|boto3|openai|anthropic|telethon";

/** Program code that talks to the network: a script, `node -e` or `python -c` with this in it fetches. */
export const NETWORK_CODE = new RegExp([
  String.raw`\bfetch\s*\(`,
  String.raw`\b(?:axios|superagent|node-fetch|undici|XMLHttpRequest|WebSocket|EventSource)\b`,
  String.raw`\b(?:require|import)\s*\(\s*["'](?:node:)?(?:${JS_NETWORK})["']\s*\)`,
  String.raw`\bfrom\s+["'](?:node:)?(?:${JS_NETWORK})["']`,
  String.raw`\bimport\s+(?:[\w.]+\s*,\s*)*(?:${PY_NETWORK})\b`,
  String.raw`\bfrom\s+(?:${PY_NETWORK}|bs4)\b`,
  String.raw`\b(?:urlopen|urlretrieve|open_connection)\b`,
  String.raw`\b(?:Invoke-WebRequest|Invoke-RestMethod|Start-BitsTransfer|Net\.WebClient|HttpClient|DownloadString|DownloadFile)\b`,
  String.raw`(?:^|[\s;|&(\x60"'])(?:curl|wget|ssh|scp|nc)(?=\s)`,
  // `["curl", "-s", url]`, `execFile("curl", [...])`: a program and its arguments, each a string of its own (E-1644).
  String.raw`["'\x60](?:curl|wget|ssh|scp|sftp|ncat|telnet|aria2c|yt-dlp)(?:\.exe)?["'\x60]\s*,\s*[\["'\x60]`,
  // Perl, Ruby, PHP, Java, .NET, Go, Rust.
  String.raw`\b(?:HTTP::Tiny|LWP::\w+|Net::(?:HTTP|FTP|SMTP|IMAP|POP3)|IO::Socket|WWW::Mechanize|TCPSocket|HTTParty|Faraday|RestClient|HttpURLConnection|TcpStream|reqwest)\b`,
  String.raw`\bURI\.open\b|\bopen-uri\b|\bjava\.net\b|\bSystem\.Net\b|"net(?:/\w+)?"`,
  String.raw`\b(?:curl_init|p?fsockopen|stream_socket_client)\s*\(|\b(?:file_get_contents|fopen|readfile)\s*\(\s*["']https?:`,
].join("|"), "i");

/** An address that only stands for one: the reserved names, and the names of XML's vocabularies. Nobody's text comes from there. */
const EXAMPLE_ADDRESS = /\bhttps?:\/\/(?:(?:[\w-]+\.)*(?:example\.(?:com|org|net)|example|test|invalid)(?::\d+)?|www\.w3\.org)(?![\w.@:-])/gi;

/** A text that a program reads or runs, which talks to the network or names an address there. */
export function talksToNetwork(text: string): boolean {
  const t = text.replace(EXAMPLE_ADDRESS, "_");
  return FETCHES.test(t) || NETWORK_CODE.test(t);
}

/** A page that asks its own server (`fetch("/api/items")`); a program that says so gets nothing. */
const OWN_ADDRESS = /\bfetch\s*\(\s*(["'`])\/(?!\/)/g;
/** Code that asks the network, not code that only names an address, as a page or a mail does. */
export const fetchesInCode = (code: string): boolean => NETWORK_CODE.test(code.replace(OWN_ADDRESS, "_"));

// ------------------------------------------------------------------ libraries

const names = (s: string): Set<string> => new Set(s.split(" "));
/** What comes with Node.js and reaches nothing beyond this computer. */
const NODE_LOCAL = names("assert assert/strict async_hooks buffer child_process cluster constants crypto diagnostics_channel events fs fs/promises module os path path/posix path/win32 perf_hooks process punycode querystring readline readline/promises sqlite stream stream/promises string_decoder test test/reporters timers timers/promises tty url util util/types v8 vm worker_threads zlib");
/** Libraries that work on what they are given. A name that is not here is as unknown as a program's. */
const JS_LOCAL = names("vitest jest @jest/globals mocha chai sinon supertest jsdom happy-dom cheerio react react-dom vue svelte preact solid-js express fastify koa hono zod yup joi ajv lodash lodash-es underscore ramda dayjs date-fns moment luxon uuid nanoid chalk kleur picocolors commander yargs minimist cac csv-parse csv-stringify papaparse xlsx exceljs pdfkit pdf-lib docx marked markdown-it ejs handlebars mustache nunjucks glob fast-glob globby minimatch fs-extra rimraf dotenv typescript tsx esbuild rollup webpack vite tsup prettier eslint globals tailwindcss postcss autoprefixer sass better-sqlite3 sqlite3 decimal.js big.js immer zustand redux clsx jsonwebtoken bcrypt bcryptjs helmet cors execa cross-spawn js-yaml yaml toml semver pino winston three d3 chart.js");
const JS_LOCAL_SCOPES = /^@(?:types|testing-library|vitejs|babel|eslint|typescript-eslint|rollup|tailwindcss|vitest|sveltejs|vue|jest)\//;
const PY_LOCAL = names("__future__ abc argparse array ast asyncio atexit base64 binascii bisect builtins bz2 calendar cmath codecs collections colorsys concurrent configparser contextlib copy csv ctypes dataclasses datetime decimal difflib dis doctest email enum errno faulthandler filecmp fileinput fnmatch fractions functools gc getopt getpass gettext glob graphlib gzip hashlib heapq hmac html http importlib inspect io ipaddress itertools json keyword linecache locale logging lzma marshal math mimetypes multiprocessing numbers operator os pathlib pdb pickle pkgutil platform plistlib pprint profile pty queue random re reprlib runpy sched secrets select selectors shelve shlex shutil signal site sqlite3 stat statistics string struct subprocess sys tarfile tempfile test textwrap threading time timeit token tokenize tomllib traceback types typing typing_extensions unicodedata unittest uuid venv warnings weakref wave xml zipfile zipimport zlib zoneinfo numpy pandas scipy sklearn matplotlib seaborn sympy networkx openpyxl xlsxwriter xlrd docx pptx PIL reportlab fpdf pypdf PyPDF2 yaml toml tomli dateutil pytz jinja2 markdown lxml pytest hypothesis attr attrs pydantic click typer rich tabulate tqdm sqlalchemy flask fastapi django dotenv freezegun chardet colorama psutil");

/**
 * The names of the libraries a text loads that this file does not know. `python`: whether the module is a file of the project;
 * a path (`./src/a.js`) is one of its own.
 */
export function unknownLibraries(text: string, python: (module: string) => boolean): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b(?:require|import)\s*\(\s*(["'`])([^"'`\n]{1,200})\1|\bfrom\s+(["'])([^"'\n]{1,200})\3|^[ \t]*import\s+(["'])([^"'\n]{1,200})\5/gm)) {
    const name = (m[2] ?? m[4] ?? m[6])!.replace(/^node:/, "");
    if (/^(?:\.{0,2}\/|\.{1,2}$|[#~]|@\/|src\/|[A-Za-z]:[\\/]|file:)/.test(name) || NODE_LOCAL.has(name) || JS_LOCAL_SCOPES.test(name)) continue;
    if (!JS_LOCAL.has(/^(?:@[^/]+\/)?[^/]+/.exec(name)?.[0] ?? name)) out.push(name);
  }
  const modules = [
    ...[...text.matchAll(/^[ \t]*from[ \t]+([A-Za-z_][\w.]*)[ \t]+import\b/gm)].map((m) => m[1]!),
    ...[...text.matchAll(/^[ \t]*import[ \t]+([A-Za-z_][\w.]*(?:[ \t]+as[ \t]+\w+)?(?:[ \t]*,[ \t]*[A-Za-z_][\w.]*(?:[ \t]+as[ \t]+\w+)?)*)[ \t]*(?:[#;].*)?$/gm)].flatMap((m) => m[1]!.split(",").map((x) => x.trim().split(/\s/)[0]!)),
  ];
  return [...out, ...modules.filter((m) => !PY_LOCAL.has(m.split(".")[0]!) && !python(m))];
}

// ------------------------------------------------------------------ other programs

/** Stands in a command for what only the running program knows: a harmless word, but no program's name. */
export const VALUE = "__VALUE__";
/** A program that is started, but which one cannot be told. */
const UNTOLD = "__UNTOLD__";

/** What stands between the bracket at `k` and the one that closes it, and where that is. */
function bracketed(text: string, k: number): { inner: string; end: number } {
  const close: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  const open: string[] = [];
  for (let i = k; i < text.length; i++) {
    const c = text[i]!;
    if (/["'`]/.test(c)) { const s = stringAt(text, i); if (s) { i = s.end - 1; continue; } }
    if (close[c]) open.push(close[c]);
    else if (c === open.at(-1) && open.pop() && !open.length) return { inner: text.slice(k + 1, i), end: i + 1 };
  }
  return { inner: text.slice(k + 1), end: text.length };
}

/** The string that is written out at `k`, with `VALUE` for what is filled in when the program runs (`${file}`, `{file}` in an f"..."). */
function stringAt(text: string, k: number): { value: string; end: number } | undefined {
  const open = /^([rbfu]{0,2})("""|'''|["'`])/i.exec(text.slice(k, k + 5));
  if (!open) return undefined;
  const quote = open[2]!;
  const fills = quote === "`" ? "${" : /f/i.test(open[1]!) ? "{" : undefined;
  let value = "";
  for (let i = k + open[0].length; i < text.length;) {
    if (text.startsWith(quote, i)) return { value, end: i + quote.length };
    if (fills && text.startsWith(fills, i) && text[i + 1] !== (fills === "{" ? "{" : "")) { i = bracketed(text, i + fills.length - 1).end; value += VALUE; continue; }
    if (text[i] === "\\") { value += text[i + 1] === "n" ? "\n" : text[i + 1] ?? ""; i += 2; continue; }
    if (text[i] === "\n" && quote.length === 1 && quote !== "`") return undefined; // not a string after all
    value += text[i++];
  }
  return undefined;
}

/** The parts of a list, at its top level. */
function items(list: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (let i = 0; i <= list.length; i++) {
    if (i === list.length || list[i] === ",") { const one = list.slice(from, i).trim(); if (one) out.push(one); from = i + 1; continue; }
    if (/["'`]/.test(list[i]!)) { const s = stringAt(list, i); if (s) i = s.end - 1; } else if (/[([{]/.test(list[i]!)) i = bracketed(list, i).end - 1;
  }
  return out;
}

const asWord = (v: string): string => (/^[\w./:@%+=-]+$/.test(v) ? v : `'${v.replaceAll("'", "'\\''")}'`);

/** What an expression says: its string, the running interpreter, both sides of `a ? "x" : "y"`, or the string a name was given. */
function told(expression: string, text: string, deep = true): string[] | undefined {
  const e = expression.trim();
  const s = stringAt(e, 0);
  if (s && s.end === e.length) return [s.value];
  if (/^process\.(?:execPath|argv0|argv\[0\])$/.test(e)) return ["node"];
  if (/^sys\.executable$/.test(e)) return ["python3"];
  const either = /\?\s*(["'`][^"'`\n]*["'`])\s*:\s*(["'`][^"'`\n]*["'`])$/.exec(e);
  if (either) return [either[1]!.slice(1, -1), either[2]!.slice(1, -1)];
  if (!deep || !/^[A-Za-z_$][\w$]*$/.test(e)) return undefined;
  const given = [...text.matchAll(new RegExp(String.raw`(?:^|[\s;{(,])${e.replace(/\$/g, "\\$")}\s*(?::\s*\w+\s*)?=(?!=)\s*([^\n]+)`, "g"))].map((m) => told(m[1]!.replace(/[;,]?\s*(?:\/\/.*|#.*)?$/, ""), text, false));
  return given.length && given.every((g) => g !== undefined) ? given.flat() : undefined;
}

/** The command that the arguments `args` of a starting function make: a whole command line, or a program with a list of words. */
function commandOf(args: string[], text: string, kind: "line" | "words" | "script"): string[] {
  let first = args[0]?.replace(/^\w+\s*=\s*(?=["'`[])/, ""); // `args=["ls"]`
  if (!first) return [UNTOLD];
  const split = /^shlex\.split\(\s*([\s\S]*)\)$/.exec(first)?.[1];
  if (split) first = split;
  const listed = (e: string): string[] | undefined => {
    const at = e.trim();
    if (/^[[(]/.test(at)) return items(bracketed(at, 0).inner).map((x) => told(x, text)?.[0] ?? VALUE);
    const name = /^[A-Za-z_$][\w$]*$/.exec(at)?.[0];
    const list = name && new RegExp(String.raw`(?:^|[\s;{(,])${name.replace(/\$/g, "\\$")}\s*=\s*\[`).exec(text);
    return list ? items(bracketed(text, list.index + list[0].length - 1).inner).map((x) => told(x, text)?.[0] ?? VALUE) : undefined;
  };
  const list = listed(first);
  if (list) return [list.length ? list.map(asWord).join(" ") : UNTOLD];
  const programs = told(first, text);
  if (!programs) return [UNTOLD];
  if (kind === "script") return programs.map((p) => `node ${asWord(p)}`);
  // `spawnSync("npm test", { shell: true })` is a whole line too.
  if (kind === "line" || programs.some((p) => /\s/.test(p) && !/[\\/]/.test(p))) return programs;
  const rest = args[1] !== undefined && /^[[A-Za-z_$]/.test(args[1]) ? listed(args[1]) ?? [VALUE] : args.slice(1).map((x) => told(x, text)?.[0] ?? VALUE);
  return programs.map((p) => [p, ...rest].map(asWord).join(" "));
}

/** A text with more than this is not read to its end. */
const MAX_STARTS = 100;
type Kind = "line" | "words" | "script";
const JS_KIND: Record<string, Kind> = { exec: "line", execSync: "line", execaCommand: "line", execaCommandSync: "line", execFile: "words", execFileSync: "words", spawn: "words", spawnSync: "words", execa: "words", execaSync: "words", fork: "script", execaNode: "script" };
const PY_CALLS = "run|call|check_call|check_output|Popen|getoutput|getstatusoutput";

/**
 * The commands that a text of JavaScript or Python starts, each as a line for bash. One that cannot be told (the program's
 * name is worked out, or the starting function is handed on) is a name that no program has.
 */
export function programsStarted(text: string): string[] {
  const calls = new Map<string, Kind>(); // the start of a call, as a pattern
  let starts = false;
  const call = (name: string, kind: Kind | undefined) => { if (kind) calls.set(name.replace(/[.$]/g, "\\$&"), kind); };
  // JavaScript: `const { execSync: run } = require("child_process")`, `import * as cp from "node:child_process"`, `promisify(execFile)`.
  for (const m of text.matchAll(/(?:\b(?:const|let|var|import)\s+(?:type\s+)?)([^;=]{1,300}?)\s*(?:=\s*(?:await\s+import|require)\s*\(\s*|\bfrom\s+)["'](?:node:)?(child_process|execa|cross-spawn)["']/g)) {
    starts = true;
    const what = m[1]!.trim(), of = m[2]!;
    for (const part of (/\{([^}]*)\}/.exec(what)?.[1] ?? "").split(",")) {
      const [name, as] = part.trim().split(/\s*:\s*|\s+as\s+/);
      if (name) call(as ?? name, JS_KIND[name]);
    }
    const whole = /^(?:\*\s*as\s+)?([A-Za-z_$][\w$]*)/.exec(what)?.[1];
    if (whole && of === "child_process") for (const [name, kind] of Object.entries(JS_KIND)) call(`${whole}.${name}`, kind);
    else if (whole) call(whole, "words");
  }
  if (/["'](?:node:)?(?:child_process|execa|cross-spawn)["']/.test(text)) {
    starts = true;
    for (const [name, kind] of Object.entries(JS_KIND)) calls.set(String.raw`["'\x60](?:node:)?child_process["'\x60]\s*\)\s*\.${name}`, kind);
  }
  for (const m of text.matchAll(/\b([A-Za-z_$][\w$]*)\s*=\s*(?:[\w$]+\.)?promisify\s*\(\s*([\w$.]+)\s*\)/g)) call(m[1]!, calls.get(m[2]!.replace(/[.$]/g, "\\$&")));
  if (/\bDeno\.(?:Command|run)\b|\bBun\.(?:spawn|\$)|["'](?:zx|shelljs|node-pty)["']/.test(text)) return [UNTOLD];
  // Python: `import subprocess as sp`, `from subprocess import run`, `os.system(...)`.
  if (/^[ \t]*(?:import|from)\b.*\bsubprocess\b/m.test(text)) {
    starts = true;
    const as = /\bimport\s+(?:[^\n]*,\s*)?subprocess\s+as\s+(\w+)/.exec(text)?.[1] ?? "subprocess";
    for (const name of PY_CALLS.split("|")) call(`${as}.${name}`, "line");
    for (const part of (/^[ \t]*from\s+subprocess\s+import\s+\(?([^)\n]*)/m.exec(text)?.[1] ?? "").split(",")) {
      const [name, as2] = part.trim().split(/\s+as\s+/);
      if (name && PY_CALLS.split("|").includes(name)) call(as2 ?? name, "line");
    }
  }
  for (const name of ["os.system", "os.popen", "asyncio.create_subprocess_shell", "pty.spawn"]) if (text.includes(name)) { starts = true; call(name, "line"); }
  if (text.includes("asyncio.create_subprocess_exec")) { starts = true; call("asyncio.create_subprocess_exec", "words"); }
  if (/\bos\.(?:exec[lv]\w*|spawn[lv]\w*|posix_spawnp?|startfile)\s*\(|^[ \t]*from\s+os\s+import\b.*\b(?:system|popen|exec\w+|spawn\w+)\b/m.test(text)) return [UNTOLD];
  if (!starts) return [];
  const out: string[] = [];
  for (const [name, kind] of calls) {
    for (const m of text.matchAll(new RegExp(String.raw`(?:^|[^\w$.])${name}\s*\(`, "g"))) {
      const at = m.index + m[0].length - 1;
      if (/\bfunction\s*$/.test(text.slice(Math.max(0, at - name.length - 20), at - name.length))) continue;
      if (out.length > MAX_STARTS) return [UNTOLD];
      out.push(...commandOf(items(bracketed(text, at).inner), text, kind));
    }
  }
  return out.length ? out : [UNTOLD]; // loaded, but how it is used cannot be told
}

// ------------------------------------------------------------------ Makefiles

const MAKE_DEFAULTS: Record<string, string> = { CC: "cc", CXX: "g++", AR: "ar", RM: "rm -f", MAKE: "make", SHELL: "/bin/sh" };

/** What a Makefile runs: the lines of its recipes and each `$(shell ...)`, with `VALUE` for what only make knows. */
export function recipes(text: string): string[] {
  const whole = text.replace(/\\\r?\n/g, " ");
  const set = new Map(Object.entries(MAKE_DEFAULTS));
  for (const m of whole.matchAll(/^[ ]*(?:export[ \t]+|override[ \t]+)?([\w.-]+)[ \t]*(?:::?:?|\?|!)?=[ \t]*(.*)$/gm)) set.set(m[1]!, m[2]!.trim());
  const fill = (s: string, deep = 3): string => s.replace(/\$(?:\(([^()$]*)\)|\{([^{}$]*)\}|[@<^+?*%|]|\$)/g, (all, a?: string, b?: string) => {
    if (all === "$$") return "$";
    const value = set.get((a ?? b ?? "").trim());
    return value !== undefined && deep > 0 ? fill(value, deep - 1) : VALUE;
  });
  const out: string[] = [];
  for (const line of whole.split(/\r?\n/)) {
    const recipe = /^\t\s*[@+-]*\s*(.+)$/.exec(line)?.[1] ?? /^[^\t#=:]+::?(?!=)[^;]*;\s*[@+-]*\s*(.+)$/.exec(line)?.[1];
    if (recipe) out.push(fill(recipe));
    for (const m of line.matchAll(/\$[({]shell\s+((?:[^()]|\([^()]*\))*)[)}]/g)) out.push(fill(m[1]!));
  }
  return out;
}
