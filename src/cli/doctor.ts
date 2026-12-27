// npm run doctor [-- --offline] [--fix[=<id>,...] [--apply]]
// Checks the whole setup and says, in plain words, what works, what does not and what to do about it:
// the configuration, each service behind a key (asked with one small read-only call), the PC, and the data folder.
// It never prints a key or a token, and on its own it changes nothing. `--fix` says what the setup chores
// (src/setup/chores.ts: a setting written twice in .env, the data folder in OneDrive, old saved credentials) would
// change; only `--fix --apply` changes anything, with a backup where a backup cannot keep a secret.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEnvFile, parseSettings, readEnvText } from "../config/env-file.ts";
import { loadStoredKeys } from "../config/keys.ts";
import { ConfigError, loadConfig, type Config } from "../config/index.ts";
import { FREE_PROVIDERS, freeProvider, listModels, pickModel, pickModels } from "../models/free-providers.ts";
import { privateRoutes } from "../models/private-routes.ts";
import { explain } from "../setup/friendly.ts";
import { CHORE_IDS, dataDirFromRealEnv, findChores, fixChore, type Chore, type ChoreId } from "../setup/chores.ts";
import { scrubCredentials, secretValues } from "../setup/credentials.ts";
import { redactRecord } from "../shared/logger.ts";
import { isEntryPoint } from "../shared/entry.ts";
import { allowedHosts } from "../http/host-guard.ts";
import { permissionModelPatched } from "../workspace/sandbox.ts";
import { piperVoiceLicence } from "../voice/voice-licence.ts";

export interface Finding {
  /** Which service this is about, for the status page (provider id, "telegram", "sms", ...). */
  id?: string;
  level: "ok" | "warn" | "fail" | "info";
  title: string;
  detail?: string;
  /** Names a check found (the models of a local Ollama), for the status page: never a key or an address. */
  names?: string[];
}

type Fetch = typeof globalThis.fetch;
const MARK: Record<Finding["level"], string> = { ok: "[ok]  ", warn: "[!]   ", fail: "[x]   ", info: "[i]   " };

// Settings that switch a feature on. A filled-in value on a line that still starts with "#" is the usual slip.
const SWITCHES = /^(GROQ_API_KEY|TELEGRAM_BOT_TOKEN|IMPEX_TELEGRAM_CHAT_IDS|GMAIL_\w+|TWILIO_\w+|IMPEX_SMS_TO|ELEVENLABS_\w+|IMPEX_CUSTOM_\w+|IMPEX_AUTONOMY|IMPEX_MAX_STEPS)$/;

/** Names of settings that have a real value in .env but sit on a commented-out line (and are not set elsewhere). */
export function commentedOut(envText: string): string[] {
  const live = parseSettings(envText.replace(/^﻿/, ""));
  const found: string[] = [];
  for (const line of envText.split(/\r?\n/)) {
    const m = /^\s*#\s*([A-Z][A-Z0-9_]*)\s*=\s*(\S+)/.exec(line);
    if (!m) continue;
    const [, name = "", value = ""] = m;
    // Template lines keep an explanation after "#" or a placeholder; a pasted value has neither.
    const placeholder = value.startsWith("#") || /^(\.\.\.|<|your|xxx|changeme|auto$|ask$|low$|\d{1,5}$|\d+\.\d+$|\.\/)/i.test(value) || /^(v\d|claude-|openai\/|127\.|whisper|canopylabs|troy$|info$|on$|off$)/i.test(value);
    if (SWITCHES.test(name) && !placeholder && !live[name]?.trim() && !found.includes(name)) found.push(name);
  }
  return found;
}

async function ask(fetchFn: Fetch, url: string, init: RequestInit = {}): Promise<{ status: number; body: any }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(20_000) });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: res.status, body };
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 160);
const said = (body: any): string => String(body?.error?.message ?? body?.description ?? body?.message ?? body?.detail?.message ?? "").slice(0, 200); // eslint-disable-line @typescript-eslint/no-explicit-any

/** One small read-only call per configured service. */
export async function checkServices(config: Config, fetchFn: Fetch = globalThis.fetch): Promise<Finding[]> {
  const out: Finding[] = [];
  const s = config.secrets;
  const run = async (id: string, title: string, fn: () => Promise<Finding>) => {
    try {
      out.push({ ...(await fn()), id });
    } catch (e) {
      out.push({ id, level: "fail", title, detail: `Could not reach the service: ${reason(e)}` });
    }
  };


  if (s.groqApiKey) {
    await run("groq", "Groq", async () => {
      const r = await ask(fetchFn, "https://api.groq.com/openai/v1/models", { headers: { authorization: `Bearer ${s.groqApiKey}` } });
      if (r.status !== 200) return { level: "fail", title: `Groq: ${r.status === 401 ? "the key was rejected" : `HTTP ${r.status}`}`, detail: r.status === 401 ? "Create a new key at console.groq.com and put it in GROQ_API_KEY." : said(r.body) };
      const ids: string[] = (r.body?.data ?? []).map((m: { id: string }) => m.id);
      const missing = [config.groq.model, ...(config.voice.enabled ? [config.voice.sttModel] : [])].filter((m) => !ids.includes(m));
      return missing.length
        ? { level: "warn", title: "Groq answers, but a model IMPEX is set to use is gone", detail: `Not offered any more: ${missing.join(", ")}. Available: ${ids.slice(0, 12).join(", ")}.` }
        : { level: "ok", title: `Groq answers (free models, and speech-to-text with ${config.voice.sttModel})` };
    });
    if (config.voice.enabled && !(s.elevenLabsApiKey && config.voice.elevenLabsVoiceId)) {
      await run("groq-voice", "Groq voice", async () => {
        const r = await ask(fetchFn, "https://api.groq.com/openai/v1/audio/speech", {
          method: "POST",
          headers: { authorization: `Bearer ${s.groqApiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ model: config.voice.ttsModel, voice: config.voice.ttsVoice, input: "Ready.", response_format: "wav" }),
        });
        if (r.status === 200) return { level: "ok", title: `Studio voice works (${config.voice.ttsModel})` };
        if (r.body?.error?.code === "model_terms_required") {
          return { level: "info", title: "Studio voice: the model's terms are not accepted yet", detail: `IMPEX speaks with the browser's and Windows' own voices meanwhile. For the studio voice, accept the terms once at console.groq.com/playground?model=${encodeURIComponent(config.voice.ttsModel)}` };
        }
        return { level: "info", title: `Studio voice is not available (HTTP ${r.status})`, detail: `${said(r.body)} IMPEX uses the browser's own voice instead.` };
      });
    }
  } else out.push({ level: "warn", title: "Groq is not set up (GROQ_API_KEY)", detail: "It is free (console.groq.com), provides chat and voice transcription." });

  if (config.custom) {
    await run("custom", "Custom model", async () => {
      const r = await ask(fetchFn, `${config.custom!.baseUrl.replace(/\/+$/, "")}/models`, { headers: s.customApiKey ? { authorization: `Bearer ${s.customApiKey}` } : {} });
      return r.status === 200
        ? { level: "ok", title: `${config.custom!.name} answers (${config.custom!.model})` }
        : { level: "fail", title: `${config.custom!.name}: HTTP ${r.status}`, detail: said(r.body) || "Check IMPEX_CUSTOM_BASE_URL and IMPEX_CUSTOM_API_KEY." };
    });
  }

  // The free and open-model providers (ADR-0027): each is asked for its model list.
  for (const p of config.freeProviders) {
    const info = freeProvider(p.id)!;
    await run(p.id, info.name, async () => {
      const ids = await listModels(p.baseUrl, p.apiKey, fetchFn, info.usable, p.model);
      const models = p.model ? [p.model] : pickModels(info, ids);
      if (p.model && !ids.map((id) => id.replace(/^models\//, "")).includes(p.model)) return { level: "warn", title: `${info.name} answers, but it does not list the model set for it (${p.model})`, detail: `It offers: ${ids.slice(0, 10).join(", ")}` };
      const how = info.keyless && !p.apiKey ? " (no key needed; used when the others are at their limit)" : "";
      return models.length ? { level: "ok", title: `${info.name} answers${how}: IMPEX will use ${models.join(", ")}` } : { level: "warn", title: `${info.name} answers, but offers no model IMPEX can use` };
    });
  }
  const unused = FREE_PROVIDERS.filter((p) => p.keyEnv && !config.freeProviders.some((f) => f.id === p.id));
  if (unused.length) {
    out.push({
      level: "info", title: "More free brains you can add (paste the key on the Models page of the window, or put it in .env; IMPEX picks the models itself)",
      detail: unused.map((p) => `${p.keyEnv}  from ${p.keyUrl}: ${p.free}`).join("\n      "),
    });
  }
  if (!config.freeProviders.some((p) => p.id === "ollama")) {
    try {
      const r = await fetchFn("http://127.0.0.1:11434/api/tags", { signal: AbortSignal.timeout(1500) });
      const names = r.ok ? (((await r.json()) as { models?: Array<{ name: string }> }).models ?? []).map((m) => m.name) : [];
      const best = pickModel(freeProvider("ollama")!, names);
      if (best) out.push({ id: "ollama-local", level: "info", title: `Ollama is running on this PC with ${names.length} model${names.length === 1 ? "" : "s"}`, detail: `Add this line to .env to let IMPEX use it:  OLLAMA_MODEL=${best}  (it keeps your mail and customer data on this computer)`, names: names.slice(0, 5) });
    } catch {
      // not running: nothing to say
    }
  }

  if (s.telegramToken) {
    await run("telegram", "Telegram", async () => {
      const r = await ask(fetchFn, `https://api.telegram.org/bot${s.telegramToken}/getMe`);
      if (r.status !== 200 || !r.body?.ok) return { level: "fail", title: "Telegram: the bot token was rejected", detail: "Get the token again from @BotFather and put it in TELEGRAM_BOT_TOKEN." };
      return config.telegramChats.length
        ? { level: "ok", title: `Telegram bot @${r.body.result?.username} is ready: IMPEX can text you there and you can text it` }
        : { level: "warn", title: `Telegram bot @${r.body.result?.username} works, but IMPEX_TELEGRAM_CHAT_IDS is empty`, detail: "Start IMPEX, message the bot once, and put the chat id it replies with in .env." };
    });
  }
  if (s.twilio && config.sms) {
    await run("sms", "SMS", async () => {
      const r = await ask(fetchFn, `https://api.twilio.com/2010-04-01/Accounts/${s.twilio!.accountSid}.json`, {
        headers: { authorization: `Basic ${Buffer.from(`${s.twilio!.accountSid}:${s.twilio!.authToken}`).toString("base64")}` },
      });
      return r.status === 200 ? { level: "ok", title: `SMS is ready: IMPEX can text ${config.sms!.to}` } : { level: "fail", title: "SMS: Twilio rejected the account id or token", detail: said(r.body) };
    });
  }
  if (s.elevenLabsApiKey) {
    await run("elevenlabs", "ElevenLabs", async () => {
      const r = await ask(fetchFn, "https://api.elevenlabs.io/v1/user", { headers: { "xi-api-key": s.elevenLabsApiKey! } });
      if (r.status !== 200) return { level: "fail", title: "ElevenLabs: the key was rejected" };
      return config.voice.elevenLabsVoiceId ? { level: "ok", title: "ElevenLabs voice is ready" } : { level: "warn", title: "ElevenLabs key works, but ELEVENLABS_VOICE_ID is not set", detail: "Copy a voice id from your ElevenLabs voice library into .env." };
    });
  }
  if (s.gmail) out.push({ level: "info", title: "Gmail is connected (checked when IMPEX starts; npm run test:live reads your profile)" });
  return out;
}

/** A setup chore as a doctor line, with the command that does it. */
export function choreFinding(c: Chore): Finding {
  return { id: c.id, level: c.level, title: c.title, detail: c.action ? `${c.detail}\n      To do it: npm run doctor -- --fix=${c.id} --apply (or "${c.action}" on the window's status page).` : c.detail };
}

/** Which chores `--fix` names: all of them, or the ones after `--fix=`. Undefined without `--fix`. */
export function fixesAsked(argv: readonly string[]): ChoreId[] | undefined {
  const arg = argv.find((a) => a === "--fix" || a.startsWith("--fix="));
  if (!arg) return undefined;
  const named = arg.includes("=") ? arg.slice(arg.indexOf("=") + 1).split(",").map((s) => s.trim()).filter(Boolean) : [...CHORE_IDS];
  const unknown = named.filter((n) => !(CHORE_IDS as readonly string[]).includes(n));
  if (unknown.length) throw new Error(`Unknown fix: ${unknown.join(", ")}. Known: ${CHORE_IDS.join(", ")}.`);
  return named as ChoreId[];
}

/** The chores to do now, credentials before a move. Asked for everything, what somebody chose on this computer stays as it is. */
export function fixesToDo(argv: readonly string[], chores: readonly Chore[]): ChoreId[] {
  const asked = fixesAsked(argv) ?? [];
  const everything = argv.includes("--fix");
  return CHORE_IDS.filter((id) => asked.includes(id) && chores.some((c) => c.id === id && c.action && !(everything && c.chosen)));
}

/** What can be told without the network. */
export function checkSetup(config: Config, o: { envText?: string; nodeVersion?: string; platform?: NodeJS.Platform; exists?: (p: string) => boolean; chores?: Chore[]; privateMode?: "strict" | "off" } = {}): Finding[] {
  const out: Finding[] = [];
  const node = Number((o.nodeVersion ?? process.versions.node).split(".")[0]);
  out.push(node >= 24 ? { level: "ok", title: `Node.js ${o.nodeVersion ?? process.versions.node}` } : { level: "fail", title: `Node.js ${o.nodeVersion ?? process.versions.node} is too old`, detail: "IMPEX needs Node.js 24 or newer (nodejs.org)." });
  if (node >= 24 && !permissionModelPatched(o.nodeVersion ?? process.versions.node)) {
    out.push({ level: "warn", title: `Node.js ${o.nodeVersion ?? process.versions.node} has a known sandbox escape (CVE-2025-55130)`, detail: "IMPEX will not run code in its workspace sandbox until Node.js is 24.13.0 or newer (nodejs.org)." });
  }
  for (const name of commentedOut(o.envText ?? "")) {
    out.push({ level: "warn", title: `${name} has a value in .env, but its line starts with "#"`, detail: 'So IMPEX ignores it. Delete the "# " at the start of that line to switch it on.' });
  }
  for (const w of config.warnings) out.push({ level: "warn", title: w });
  const exists = o.exists ?? fs.existsSync;
  const windows = (o.platform ?? process.platform) === "win32";
  if (!config.secrets.apiToken) out.push({ level: "warn", title: "The chat window is not set up (IMPEX_API_TOKEN)", detail: "Run once: npm run setup" });
  else out.push({ level: "ok", title: `Chat window: npm run app (or the IMPEX icon) opens http://127.0.0.1:${config.apiPort}/` });
  if (!windows) out.push({ level: "info", title: "PC control, screen reading and desktop notifications are for Windows" });
  else if (!config.pcControl) out.push({ level: "info", title: "PC control is off (IMPEX_PC_CONTROL=on switches it on)" });
  else {
    const browser = ["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe"].some((tail) => [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].some((root) => root && exists(path.join(root, tail))));
    out.push({ level: "ok", title: "PC control is on: commands, files, apps, reading and operating windows, keyboard, mouse, speech" });
    if (!browser) out.push({ level: "warn", title: "Neither Chrome nor Edge was found", detail: "The chat window then opens as an ordinary tab in your default browser; browser control needs Chrome." });
  }
  out.push({ level: config.selfImprove ? "ok" : "info", title: config.selfImprove ? "Self-improvement is on: lessons from mistakes, the skill library, reflection" : "Self-improvement is off (IMPEX_SELF_IMPROVE=on switches it on)" });
  const auto = { ask: "asks before anything that changes something (the chat window raises it to full access each time it opens)", auto: "acts without asking until a task has read outside text", full: "acts without ever asking" }[config.autonomy];
  out.push({ level: config.autonomy === "full" ? "warn" : "info", title: `Autonomy from .env: ${config.autonomy} - ${auto}` });
  const reach = [config.secrets.telegramToken && config.telegramChats.length ? "Telegram" : "", config.sms ? "SMS" : "", config.secrets.gmail ? "email" : ""].filter(Boolean);
  out.push(reach.length
    ? { level: "ok", title: `IMPEX can message your phone on: ${reach.join(", ")}` }
    : { level: "warn", title: "IMPEX cannot message your phone yet", detail: "Its own messages reach the chat window and a Windows notification only. Telegram is the quickest to set up (guide, step 2)." });
  try {
    fs.mkdirSync(config.dataDir, { recursive: true });
    const probe = path.join(config.dataDir, `.doctor-${process.pid}.tmp`);
    try { fs.writeFileSync(probe, "x".repeat(4096)); } finally { fs.rmSync(probe, { force: true }); } // the right to write says nothing about a full disk (GitHub 250)
    out.push({ level: "ok", title: `Data folder: ${config.dataDir}` });
  } catch (e) {
    const c = (e as NodeJS.ErrnoException).code;
    out.push(c === "ENOSPC" || c === "EEXIST" || c === "ENOTDIR"
      ? { level: "fail", title: `${explain(e).what.replace(/\.$/, "")}${c === "ENOSPC" ? `: ${config.dataDir}` : ""}`, detail: explain(e).fix }
      : { level: "fail", title: `The data folder cannot be written: ${config.dataDir}` });
  }
  out.push(privateFinding(config, o.privateMode));
  const spoken = voiceFinding(config.dataDir);
  if (spoken) out.push(spoken);
  const behind = webFinding(config);
  if (behind) out.push(behind);
  for (const c of o.chores ?? []) out.push(choreFinding(c));
  return out;
}

/**
 * E-449: an https address that reaches this copy (IMPEX_PUBLIC_URL) means a proxy in front of it, since IMPEX itself
 * serves plain http on 127.0.0.1. Without IMPEX_TRUST_PROXY every sign-in try then comes from 127.0.0.1, and five wrong
 * tries by anyone lock everyone out. Also lists the names the window answers to (others get 421).
 */
export function webFinding(config: Config): Finding | undefined {
  const { publicUrl, trustProxy, hosts, tunnel } = config.web;
  if (!publicUrl || tunnel) return undefined;
  const names = [...allowedHosts({ configured: hosts, tunnel, machine: os.hostname() }).names].join(", ");
  if (!trustProxy) {
    return {
      id: "trust-proxy", level: "warn",
      title: "IMPEX_TRUST_PROXY is not set, but IMPEX_PUBLIC_URL says a proxy is in front of this IMPEX",
      detail: `Every sign-in try then counts as 127.0.0.1, so wrong tries by anyone lock out everyone. Set IMPEX_TRUST_PROXY=xff for Caddy or nginx, cloudflare for cloudflared, or none to keep it this way.\n      The window answers to: ${names}, and IP addresses (IMPEX_HTTP_HOSTS adds more).`,
    };
  }
  return { id: "trust-proxy", level: "ok", title: `Sign-in lock-out believes the ${trustProxy} proxy; the window answers to: ${names}, and IP addresses` };
}

/** Michael's private-routing setting, read from the data folder without creating anything (`strict` when unset or unreadable). */
export function readPrivateMode(dataDir: string): "strict" | "off" {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dataDir, "settings.json"), "utf8")) as { privateRouting?: unknown };
    return parsed.privateRouting === "off" ? "off" : "strict";
  } catch {
    return "strict";
  }
}

/** E-610: which private-safe model route is set up for mail, contacts and customer records, and what to add for free when none is. */
export function privateFinding(config: Config, mode: "strict" | "off" = "strict"): Finding {
  const on = new Set<string>(config.freeProviders.map((p) => p.id));
  if (config.secrets.groqApiKey) on.add("groq");
  if (config.custom?.keepsPrivate) on.add("custom"); // his own endpoint, by his own word (E-93)
  const r = privateRoutes({ mode, on });
  return {
    id: "private-routes",
    level: mode === "off" ? "info" : r.ready ? "ok" : r.blocked ? "warn" : "info",
    title: `Business data (mail, contacts, customer records): ${r.summary}`,
    ...(r.add.length && !r.ready && mode === "strict" ? { detail: `Free ways to add one:\n      ${r.add.join("\n      ")}` } : {}),
  };
}

/** E-1222: which local voice is installed here, and whether its licence lets it speak to customers. */
export function voiceFinding(dataDir: string): Finding | undefined {
  const v = piperVoiceLicence(path.join(dataDir, "piper", "voice.onnx"));
  if (!v) return undefined;
  const id = "voice-licence";
  if (v.business) return { id, level: "ok", title: `Local voice: ${v.voice} (${v.licence}), also allowed in a business` };
  const other = "Voices with that right, free: john or norman (US, public domain), cori (British, public domain), northern_english_male (CC BY-SA 4.0), from huggingface.co/rhasspy/piper-voices. Put its two files in data/piper as voice.onnx and voice.onnx.json.";
  return v.business === false
    ? { id, level: "info", title: `Local voice: ${v.voice}, for private use only (${v.licence})`, detail: `Fine while it talks only to you. It may not speak to customers or in anything sold.\n      ${other}` }
    : { id, level: "info", title: `Local voice: ${v.voice}; its licence is not known to IMPEX`, detail: `Read its model card before it speaks to customers.\n      ${other}` };
}

export function render(findings: Finding[]): string {
  return findings.map((f) => `${MARK[f.level]}${f.title}${f.detail ? `\n      ${f.detail}` : ""}`).join("\n");
}

if (isEntryPoint(import.meta.url)) {
  process.chdir(path.resolve(import.meta.dirname, "../.."));
  const envFile = path.resolve(".env");
  const envText = readEnvText(envFile)?.text ?? "";
  loadEnvFile(envFile);
  loadStoredKeys();
  let config: Config | undefined;
  try {
    config = loadConfig(process.env);
  } catch (e) {
    console.log(`${MARK.fail}${e instanceof ConfigError ? e.message : String(e)}`);
    for (const name of commentedOut(envText)) console.log(`${MARK.warn}${name} has a value in .env, but its line starts with "#": delete the "# " to switch it on.`);
    process.exitCode = 1;
  }
  let fixes: ChoreId[] | undefined;
  try {
    fixes = fixesAsked(process.argv);
  } catch (e) {
    console.log(`${MARK.fail}${(e as Error).message}`);
    process.exitCode = 1;
    config = undefined;
  }
  if (config) {
    const apply = Boolean(fixes) && process.argv.includes("--apply");
    const secrets = secretValues(config);
    const redact = (t: string) => redactRecord(t, secrets);
    const ctx = { envFile, dataDir: config.dataDir, fromRealEnv: dataDirFromRealEnv() };
    const chores = findChores({ ...ctx, credentials: await scrubCredentials(config.dataDir, redact) });
    const findings = checkSetup(config, { envText, chores, privateMode: readPrivateMode(config.dataDir) });
    console.log("IMPEX doctor\n\nSetup");
    console.log(render(findings));
    if (!chores.some((c) => c.id === "old-credentials")) console.log(`${MARK.ok}No saved password or key was found in the task history, log, memory or saved conversations`);
    let changed = false;
    if (fixes) {
      console.log(`\nFixes (${apply ? "applying" : "a dry run: add --apply to make these changes"})`);
      const todo = fixesToDo(process.argv, chores);
      if (!todo.length) console.log(`${MARK.ok}Nothing to fix.`);
      for (const id of todo) {
        const r = await fixChore(id, { ...ctx, apply, redact });
        changed ||= r.changed;
        console.log(`${r.ok ? (r.changed ? MARK.ok : MARK.info) : MARK.fail}${id}: ${r.message}`);
        if (!r.ok) process.exitCode = 1;
      }
    }
    if (process.argv.includes("--offline")) console.log("\n(Services were not checked: --offline.)");
    else {
      console.log("\nServices (one small read-only call each)");
      const services = await checkServices(config);
      console.log(render(services));
      findings.push(...services);
    }
    const bad = findings.filter((f) => f.level === "fail").length;
    const warn = findings.filter((f) => f.level === "warn").length;
    console.log(`\n${bad ? `${bad} thing${bad === 1 ? "" : "s"} broken, ` : ""}${warn} thing${warn === 1 ? "" : "s"} to look at${changed ? " before the fixes: run npm run doctor again to see what is left." : ". Nothing was changed."}`);
    if (bad) process.exitCode = 1;
  }
}
