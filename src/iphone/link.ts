// Brings the free iPhone link up and keeps it up (ADR-0315): the phone on a USB cable, Apple's own USB service, go-ios
// (free, open source) for the iOS 17+ tunnel and to start the helper (WebDriverAgent, signed with a free Apple ID).
// Whatever is missing is answered with the one next step for Michael; nothing here installs, signs or pays for anything.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { NotAttempted } from "../tools/outcome.ts";
import { childEnv, runProcess } from "../tools/builtin/pc.ts";
import { createUsbmux, MuxMissing, type Usbmux } from "./usbmux.ts";
import { createWda, WdaUnreachable, type Wda } from "./wda.ts";

export const WDA_PORT = 8100;
/** Every go-ios command here uses its own tunnel service port, so another program's go-ios is left alone. */
const AGENT_PORT = "28100";
export const SETUP_DOC = "docs/iphone-control.md";

/** The link is not up; the message is the next step for Michael. Nothing was done on the phone. */
export class IphoneNotReady extends NotAttempted {
  override name = "IphoneNotReady";
}

export interface InstalledApp { bundleId: string; name: string }
export interface Check { what: string; ok: boolean; next?: string }
export interface Running { exited(): boolean; output(): string; kill(): void }
export interface GoIos {
  run(args: string[], timeoutMs: number, signal?: AbortSignal): Promise<{ stdout: string; stderr: string; code: number | null }>;
  start(args: string[]): Running;
}

export interface IphoneLink {
  /** The phone, ready to be driven. Starts whatever is not running; throws `IphoneNotReady` with the next step. */
  ready(signal?: AbortSignal): Promise<Wda>;
  /** What is in place and what is missing, without starting anything. */
  check(signal?: AbortSignal): Promise<Check[]>;
  /** The apps on the phone (empty when go-ios is not installed). */
  apps(signal?: AbortSignal): Promise<InstalledApp[]>;
  close(): void;
}

export interface LinkOptions {
  mux?: Usbmux;
  /** go-ios, or undefined when it is not installed. */
  goIos?: () => GoIos | undefined;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** How long the helper gets to start on the phone. */
  startMs?: number;
  tunnelMs?: number;
  statusMs?: number;
}

export function goIosPath(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, exists: (p: string) => boolean = existsSync): string | undefined {
  const exe = platform === "win32" ? "ios.exe" : "ios";
  const p = platform === "win32" ? path.win32 : path.posix;
  const dirs = [
    ...(platform === "win32" ? [env.APPDATA && p.join(env.APPDATA, "npm"), env.LOCALAPPDATA && p.join(env.LOCALAPPDATA, "SideTap", "bin")] : []),
    ...(env.PATH ?? env.Path ?? "").split(p.delimiter),
  ].filter((d): d is string => Boolean(d) && p.isAbsolute(d!)); // never a program out of the current folder
  return dirs.map((d) => p.join(d, exe)).find(exists);
}

function systemGoIos(): GoIos | undefined {
  const exe = goIosPath();
  if (!exe) return undefined;
  const env = { ...childEnv(), GO_IOS_AGENT_PORT: AGENT_PORT };
  return {
    run: (args, timeoutMs, signal) => runProcess(exe, args, { signal: signal ?? new AbortController().signal, timeoutMs, env }),
    start(args) {
      const child = spawn(exe, args, { windowsHide: true, env, stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let gone = false;
      const keep = (c: Buffer) => { out = (out + c.toString("utf8")).slice(-8_000); };
      child.stdout.on("data", keep);
      child.stderr.on("data", keep);
      child.on("error", (e) => { gone = true; keep(Buffer.from(e.message)); });
      child.on("exit", () => { gone = true; });
      return { exited: () => gone, output: () => out, kill: () => { if (!gone) child.kill(); } };
    },
  };
}

function jsonLines(text: string): Array<Record<string, unknown>> {
  return text.split(/\r?\n/).flatMap((l) => {
    if (!l.trim().startsWith("{") && !l.trim().startsWith("[")) return [];
    try {
      const v: unknown = JSON.parse(l);
      return (Array.isArray(v) ? v : [v]).filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null);
    } catch { return []; }
  });
}

const HELPER = /webdriveragent|\.xctrunner$/i;
const UNLOCK = "Unlock the iPhone and keep its screen on, then ask again.";
const NEXT = {
  service: "Install \"Apple Devices\" (free) from the Microsoft Store on this PC and open it once.",
  cable: "Plug the iPhone into this PC with a USB cable, unlock it and tap Trust.",
  goIos: `Install go-ios on this PC (free): npm install -g go-ios. The steps are in ${SETUP_DOC}.`,
  helper: `Put the control helper (WebDriverAgent) on the iPhone with a free Apple ID; the steps are in ${SETUP_DOC}.`,
  trust: "On the iPhone open Settings, General, VPN & Device Management and trust the developer profile, then ask again.",
  expired: `The helper's free signature lasts 7 days and has run out. Install the helper again (the weekly step in ${SETUP_DOC}).`,
  developer: "On the iPhone turn on Settings, Privacy & Security, Developer Mode, restart it, then ask again.",
} as const;

/** The next step a go-ios failure points to, or undefined. */
export function stepFor(output: string): string | undefined {
  if (/not been explicitly trusted|untrusted developer|invalid code signature|profile has not been/i.test(output)) return `${NEXT.trust} If it is trusted already: ${NEXT.expired}`;
  if (/expired|0xe8008018|ApplicationVerificationFailed|no longer valid/i.test(output)) return NEXT.expired;
  if (/developer mode/i.test(output)) return NEXT.developer;
  if (/DeviceLocked|PasswordProtected|device is locked|passcode/i.test(output)) return UNLOCK;
  if (/PairingDialogResponsePending|UserDeniedPairing|InvalidHostID|not paired|pair ?record/i.test(output)) return NEXT.cable;
  return undefined;
}

export function createIphoneLink(o: LinkOptions = {}): IphoneLink {
  const mux = o.mux ?? createUsbmux();
  const goIos = o.goIos ?? systemGoIos;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => { setTimeout(r, ms); }));
  const now = o.now ?? Date.now;
  let udid: string | undefined;
  let tunnel: Running | undefined;
  let helper: Running | undefined;
  let starting: Promise<void> | undefined;
  let appsAt = 0;
  let known: InstalledApp[] = [];
  let closed = false;

  // The identifier names one person's phone: it goes to go-ios and nowhere else.
  const clean = (text: string) => text.replace(/\b[0-9A-F]{8}-[0-9A-F]{16}\b|\b[0-9a-f]{40}\b/gi, "(phone)");

  async function phone(): Promise<{ deviceId: number; udid: string }> {
    let list;
    try { list = await mux.devices(); } catch (e) {
      throw e instanceof MuxMissing ? new IphoneNotReady(`IMPEX cannot reach an iPhone from this PC yet. ${NEXT.service}`) : new IphoneNotReady(`Apple's USB service has a problem (${(e as Error).message}). Unplug the iPhone and plug it in again.`);
    }
    // The phone used before, so a second device on a cable is never picked up half way through a task.
    const d = list.find((x) => x.udid === udid) ?? (udid ? undefined : list[0]);
    if (!d) {
      udid = undefined;
      known = [];
      throw new IphoneNotReady(`The iPhone is not connected. ${NEXT.cable}`);
    }
    udid = d.udid;
    return d;
  }
  const open = async () => mux.connect((await phone()).deviceId, WDA_PORT);
  const wda = createWda({ open });
  const probe = createWda({ open, timeoutMs: o.statusMs ?? 4_000 });
  const forPhone = (args: string[]) => (udid ? [...args, `--udid=${udid}`] : args);

  /** up: the helper answers. down: nothing listens on the phone. stuck: it took the connection and said nothing. */
  async function state(signal?: AbortSignal): Promise<"up" | "down" | "stuck"> {
    try { return (await probe.status(signal)).ready ? "up" : "stuck"; } catch (e) {
      signal?.throwIfAborted();
      return e instanceof WdaUnreachable ? "down" : "stuck";
    }
  }

  async function installed(g: GoIos, signal?: AbortSignal): Promise<InstalledApp[]> {
    const r = await g.run(forPhone(["apps", "--all"]), 30_000, signal).catch((e: unknown) => ({ stdout: "", stderr: (e as Error).message, code: 1 }));
    const list = jsonLines(r.stdout).flatMap((a) => {
      const id = a.CFBundleIdentifier;
      const name = [a.CFBundleDisplayName, a.CFBundleName].find((x): x is string => typeof x === "string" && x.trim() !== "");
      return typeof id === "string" && /^[\w.-]{3,155}$/.test(id) ? [{ bundleId: id, name: (name ?? id).replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, 80) }] : [];
    });
    if (!list.length) throw new IphoneNotReady(`The iPhone did not show its apps. ${stepFor(`${r.stdout}\n${r.stderr}`) ?? UNLOCK}`);
    known = list;
    appsAt = now();
    return list;
  }

  async function tunnelUp(g: GoIos, signal?: AbortSignal): Promise<boolean> {
    const r = await g.run(["tunnel", "ls"], 10_000, signal).catch(() => undefined);
    return r !== undefined && jsonLines(`${r.stdout}\n${r.stderr}`).some((x) => !x.level && x.address && x.rsdPort && (x.udid === undefined || x.udid === udid));
  }

  async function start(signal?: AbortSignal): Promise<void> {
    await phone();
    let is = await state(signal);
    if (is === "up") return;
    const g = goIos();
    if (!g) throw new IphoneNotReady(`The iPhone is connected, but the control helper is not running on it. ${NEXT.goIos}`);
    if (is === "stuck") {
      // An app that never answers blocks the helper; bringing the Home Screen up frees it without a restart.
      await g.run(forPhone(["launch", "com.apple.springboard"]), 20_000, signal).catch(() => undefined);
      for (let i = 0; i < 6 && is === "stuck"; i++) { await sleep(2_000); is = await state(signal); }
      if (is === "up") return;
      helper?.kill();
      helper = undefined;
    }
    const app = (await installed(g, signal)).find((a) => HELPER.test(a.bundleId));
    if (!app) throw new IphoneNotReady(`The control helper is not on the iPhone. ${NEXT.helper}`);
    if (!await tunnelUp(g, signal)) {
      tunnel?.kill();
      tunnel = g.start(["tunnel", "start", "--userspace"]);
      const until = now() + (o.tunnelMs ?? 15_000);
      let up = false;
      while (!up && !tunnel.exited() && now() < until) { await sleep(500); up = await tunnelUp(g, signal); }
      if (!up) {
        const out = tunnel.output();
        tunnel.kill();
        tunnel = undefined;
        throw new IphoneNotReady(`The connection to the iPhone's developer services did not start. ${stepFor(out) ?? `${UNLOCK} If it stays like this, unplug the cable and plug it in again.`}`);
      }
    }
    // Apple's developer image: needed for the helper, removed by every iOS update. Mounting it again needs an unlocked phone.
    const listed = await g.run(forPhone(["image", "list"]), 15_000, signal).catch(() => undefined);
    if (!listed || !jsonLines(`${listed.stdout}\n${listed.stderr}`).some((x) => x.signature)) {
      const r = await g.run(forPhone(["image", "auto"]), 180_000, signal).catch((e: unknown) => ({ stdout: "", stderr: (e as Error).message, code: 1 }));
      const step = r.code === 0 ? undefined : stepFor(`${r.stdout}\n${r.stderr}`);
      if (step) throw new IphoneNotReady(`Apple's developer files could not be put on the iPhone. ${step}`);
    }
    helper?.kill();
    // USE_IP keeps the helper on the phone's own loopback: reachable over this cable, not from the Wi-Fi network.
    helper = g.start(forPhone(["runwda", `--bundleid=${app.bundleId}`, `--testrunnerbundleid=${app.bundleId}`, "--xctestconfig=WebDriverAgentRunner.xctest", "--env=USE_IP=127.0.0.1"]));
    const until = now() + (o.startMs ?? 45_000);
    while (now() < until) {
      await sleep(1_000);
      signal?.throwIfAborted();
      if (await state(signal) === "up") return;
      if (helper.exited()) break;
    }
    const out = helper.output();
    helper.kill();
    helper = undefined;
    const last = clean(out).trim().split(/\r?\n/).at(-1)?.slice(0, 200);
    throw new IphoneNotReady(`The control helper did not start on the iPhone. ${stepFor(out) ?? `${UNLOCK} If it stays like this: ${NEXT.expired}${last ? ` (go-ios said: ${last})` : ""}`}`);
  }

  return {
    async ready(signal) {
      if (closed) throw new IphoneNotReady("IMPEX is closing.");
      // One start at a time; a caller that stops does not stop it for the others.
      starting ??= start().finally(() => { starting = undefined; });
      const stopped = new Promise<never>((_, no) => { signal?.addEventListener("abort", () => no(signal.reason instanceof Error ? signal.reason : new Error("stopped")), { once: true }); });
      signal?.throwIfAborted();
      await (signal ? Promise.race([starting, stopped]) : starting);
      return wda;
    },
    async check(signal) {
      const out: Check[] = [];
      const add = (what: string, ok: boolean, next?: string) => { out.push({ what, ok, ...(ok || !next ? {} : { next }) }); return ok; };
      let list: Awaited<ReturnType<Usbmux["devices"]>> | undefined;
      try { list = await mux.devices(); add("Apple's USB service on this PC", true); } catch { add("Apple's USB service on this PC", false, NEXT.service); }
      if (!add("iPhone on the cable", Boolean(list?.length), list ? NEXT.cable : undefined)) return out;
      const g = goIos();
      add("go-ios on this PC", Boolean(g), NEXT.goIos);
      try { await phone(); } catch (e) { add("iPhone answers", false, (e as Error).message); return out; }
      if (await state(signal) === "up") {
        add("control helper running on the iPhone", true);
        const locked = await wda.locked(signal).catch(() => true);
        add("iPhone unlocked", !locked, UNLOCK);
        return out;
      }
      if (g) {
        try { add("control helper on the iPhone", (await installed(g, signal)).some((a) => HELPER.test(a.bundleId)), NEXT.helper); } catch (e) { add("control helper on the iPhone", false, (e as Error).message); }
      }
      add("control helper running on the iPhone", false, "IMPEX starts it by itself the next time it uses the iPhone.");
      return out;
    },
    async apps(signal) {
      if (known.length && now() - appsAt < 10 * 60_000) return known;
      const g = goIos();
      if (!g) return known;
      await phone();
      return installed(g, signal).catch(() => known);
    },
    close() {
      closed = true;
      helper?.kill();
      tunnel?.kill();
      helper = tunnel = undefined;
    },
  };
}
