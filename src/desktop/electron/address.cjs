// Where IMPEX answers, and the code the window signs in with (E-1718). Both stand in .env and can change while the window is open for
// weeks: another port, a new sign-in code. They were read once, as the window opened; after a change it looked for IMPEX at the old
// port for good, or opened a page that asked the owner to sign in. No Electron in here, so the tests run it as it is.
"use strict";
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");

/** Windows' editors save UTF-16 too: the same cases as in src/config/env-file.ts. */
function decode(bytes) {
  const [a, b] = bytes;
  const text = a === 0xfe && b === 0xff ? Buffer.from(bytes.subarray(0, bytes.length & ~1)).swap16().toString("utf16le")
    : (a === 0xff && b === 0xfe) || b === 0 ? bytes.toString("utf16le") : bytes.toString("utf8");
  return text.replace(/^\ufeff/, "");
}

/**
 * The settings a .env holds, as IMPEX's Node reads them. Not with `parseEnv`: the older one inside Electron takes a line without "=" for
 * the beginning of the next name, and ends the whole window at a quoted value in a last line without a line end (E-1744).
 */
function settingsIn(text) {
  const found = {}, lines = text.replaceAll("\r", "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const [, name, value] = /^\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*=\s*(.*)$/.exec(lines[i]) ?? [];
    if (!name) continue;
    const quote = /^["'`]/.exec(value)?.[0];
    const rest = [value, ...(quote ? lines.slice(i + 1) : [])].join("\n"); // a quoted value may run over several lines
    const end = quote ? rest.indexOf(quote, 1) : -1;
    if (end < 0) { found[name] = quote ? value : value.split("#")[0]; continue; } // a quote that is never closed belongs to the value
    found[name] = quote === '"' ? rest.slice(1, end).replaceAll("\\n", "\n") : rest.slice(1, end);
    i += rest.slice(0, end).split("\n").length - 1;
  }
  return found;
}

/**
 * One of IMPEX's settings, as its next start reads it: what this app was started with counts more than .env, and IMPEX gets that too.
 * The file is read each time. While it cannot be read (an editor is saving it), what it said before counts.
 */
function createSettings(file, environment = process.env) {
  let kept = {};
  return (name) => {
    try { kept = settingsIn(decode(fs.readFileSync(file))); } catch (e) { if (e.code === "ENOENT") kept = {}; }
    return String(environment[name] ?? kept[name] ?? "").trim();
  };
}

/**
 * `key`: what this window and IMPEX share, so IMPEX knows that a request comes from here and not from another program on this computer that
 * has read the sign-in code (ADR-0408). It stands in no file. An IMPEX that opened this window, or started before it, gave it; an IMPEX
 * that this window starts gets a new one. When the two do not know each other, IMPEX gives its own to the open window (main.cjs, `--key`).
 */
function createAddress({ setting, key: handed }) {
  const named = () => {
    const port = Number(setting("IMPEX_API_PORT"));
    return new URL(`http://127.0.0.1:${Number.isInteger(port) && port > 0 && port < 65_536 ? port : 7700}`).origin;
  };
  const written = () => setting("IMPEX_API_TOKEN");
  let at = named(); // where IMPEX answered last
  let code = written(); // what the page was opened with
  const isKey = (k) => typeof k === "string" && /^[\w-]{32,}$/.test(k);
  const newKey = () => randomBytes(32).toString("base64url");
  let key = isKey(handed) ? handed : newKey();
  const proof = () => ({ "x-impex-proof": `window ${key}` });
  const answers = async (base) => {
    try { return (await fetch(`${base}/health`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; }
  };
  const ask = (route, as, { ms = 10_000, signal = AbortSignal.timeout(ms), ...init } = {}) =>
    fetch(at + route, { ...init, headers: { ...init.headers, authorization: `Bearer ${as}`, "content-type": "application/json", ...proof() }, signal });
  /** What an answer says about the key (its header, one or several): "unknown", and IMPEX is asked for the right one. */
  const answered = (note) => {
    if (![note].flat().includes("unknown")) return false;
    ask("/v1/window", written() || code, { method: "POST", body: "{}" }).catch(() => {}); // IMPEX hands it over, once in a few seconds at most (who.ts)
    return true;
  };
  const noteOn = (answer) => answer.headers.get("x-impex-window");
  return {
    base: () => at,
    /** Is this one of IMPEX's own pages? "http://127.0.0.1:7700@elsewhere/" begins like one and comes from elsewhere (E-1740). */
    owns(url) { try { return new URL(url).origin === at; } catch { return false; } },
    /** Does IMPEX answer: where it did last, else at the port .env names now. A changed port counts from IMPEX's next start. */
    async healthy() {
      if (await answers(at)) return true;
      const now = named();
      if (now === at || !(await answers(now))) return false;
      at = now;
      return true;
    },
    /** The app's page, signed in; the code goes after "#" and is never sent. */
    page(wake) {
      code = written();
      return `${at}/#token=${encodeURIComponent(code)}${wake ? "&wake=1" : ""}`;
    },
    /** Does the open page have to be opened again? Only once IMPEX takes the code that .env has now. */
    async signedOut() {
      const now = written();
      if (!now || now === code) return false;
      try { return (await ask("/v1/state", now)).ok; } catch { return false; }
    },
    /** Asks IMPEX as its owner: with the code in .env, else with the one the page has (.env was changed, and IMPEX has not been started again since). */
    async ask(route, init) {
      for (let tries = 0; ; tries++) {
        let answer = await ask(route, written(), init);
        if (answer.status === 401 && code !== written()) answer = await ask(route, code, init);
        if (!answered(noteOn(answer)) || answer.status !== 409 || tries >= 10) return answer;
        await new Promise((r) => setTimeout(r, 700)); // the key is on its way
      }
    },
    /** What every request of IMPEX's own page shows (main.cjs adds it), and what the answer to one says about it. */
    proof, answered,
    /** An IMPEX has handed over its key. */
    take(k) { if (isKey(k)) key = k; },
    /** The key for the environment of the app that goes on after this one. */
    given: () => ({ IMPEX_WINDOW_KEY: key }),
    /** The key for an IMPEX that this window starts: always a new one, because any program can hand the window a key (`--key`) and stop IMPEX. */
    fresh() { key = newKey(); return this.given(); },
  };
}

module.exports = { createSettings, createAddress };
