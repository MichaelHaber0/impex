// Electron, the desktop pet (PC only). IMPEX starts it as its own child process when it starts, and it ends with
// IMPEX: the pet quits when IMPEX closes its stdin (a stop, a restart, a crash) or when IMPEX's pid is gone.
// They talk in JSON lines: the pet says "hello" (with the key IMPEX gave it), "removed", "open" (open the IMPEX window) and "ask"; IMPEX says
// "show", "answer" and "quit". The pet is shown again by the desktop_pet tool ("bring back electron").
import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { petEnabled, setPetEnabled } from "./state.ts";

export const PET_APP_DIR = path.resolve(import.meta.dirname, "electron");

/** Where the Electron executable is, or undefined when the electron package is not installed. */
export function electronExecutable(): string | undefined {
  try {
    const p = createRequire(import.meta.url)("electron") as unknown;
    return typeof p === "string" ? p : undefined;
  } catch {
    return undefined;
  }
}

export interface PetDeps {
  platform: NodeJS.Platform;
  dataDir: string;
  spawn?: typeof nodeSpawn;
  electron?: () => string | undefined;
  appDir?: string;
  /** Open the IMPEX chat window. */
  openChat?: () => void;
  /** Ask IMPEX something from the pet's speech bubble; resolves to the reply. */
  ask?: (text: string) => Promise<string>;
  log?: (event: string, detail?: Record<string, unknown>) => void;
  env?: NodeJS.ProcessEnv;
}

export interface Pet {
  running(): boolean;
  /** Turn the pet on (remembered) and put it on screen. Returns what happened, in words. */
  show(): string;
  /** Turn the pet off (remembered) and take it off screen. */
  hide(): string;
  /** End the pet process without changing the on/off setting (IMPEX is stopping). */
  stop(): void;
  status(): string;
}

const MAX_CRASH_RESTARTS = 3;
let seq = 0; // pipe names stay unique within this process

export function createPet(deps: PetDeps): Pet {
  const spawn = deps.spawn ?? nodeSpawn;
  const log = deps.log ?? (() => {});
  let child: ChildProcess | undefined;
  let server: net.Server | undefined;
  let conn: net.Socket | undefined;
  let stopping = false;
  let crashes = 0;

  const send = (msg: Record<string, unknown>) => {
    try { conn?.write(`${JSON.stringify(msg)}\n`); } catch { /* the pet is gone */ }
  };

  // The link: a named pipe (a Unix socket elsewhere) that only this IMPEX listens on. When IMPEX ends, the pipe
  // closes and the pet quits. (Electron's main process cannot read a piped stdin on Windows.)
  // Any program can find it, and what the pet asks counts as Michael's words: the first line shows the key only the pet has (ADR-0408).
  const openLink = (key: string): string => {
    const name = `impex-pet-${process.pid}-${++seq}`;
    const where = process.platform === "win32" ? `\\\\.\\pipe\\${name}` : path.join(os.tmpdir(), `${name}.sock`);
    const s = net.createServer((sock) => {
      let buf = "", known = false;
      const isThePet = (line: string): boolean => {
        try { const m = JSON.parse(line) as { event?: unknown; key?: unknown }; return m.event === "hello" && m.key === key; } catch { return false; }
      };
      sock.on("data", (d: Buffer) => {
        buf += d.toString("utf8");
        let i: number;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!known) {
            if (!isThePet(line)) return void sock.destroy();
            known = true;
            conn?.destroy();
            conn = sock;
          } else if (line) onLine(line);
        }
        if (buf.length > 100_000) buf = "";
      });
      sock.on("error", () => {});
      sock.on("close", () => { if (conn === sock) conn = undefined; });
    });
    s.on("error", (e) => log("pet_link_failed", { detail: e.message }));
    s.listen(where);
    s.unref();
    server = s;
    return where;
  };
  const closeLink = () => {
    conn?.end();
    conn = undefined;
    server?.close();
    server = undefined;
  };

  const onLine = (line: string) => {
    let msg: { event?: unknown; id?: unknown; text?: unknown };
    try { msg = JSON.parse(line) as typeof msg; } catch { return; }
    if (msg.event === "removed") {
      setPetEnabled(deps.dataDir, false);
      log("pet_removed");
    } else if (msg.event === "open") {
      deps.openChat?.();
    } else if (msg.event === "ask" && typeof msg.text === "string" && msg.text.trim()) {
      const id = msg.id;
      const ask = deps.ask ?? (async () => "I can't answer from here right now. Open the IMPEX window.");
      void ask(msg.text.trim().slice(0, 2000)).then(
        (text) => send({ cmd: "answer", id, text }),
        (e: unknown) => send({ cmd: "answer", id, text: `Sorry, that didn't work: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300) }),
      );
    }
  };

  const launch = (): string => {
    if (deps.platform !== "win32") return "The desktop pet only runs on the PC.";
    if (child) return "Electron is already on your screen.";
    const exe = (deps.electron ?? electronExecutable)();
    if (!exe) return "Electron (the pet) is not installed: run npm install in impex-core.";
    stopping = false;
    const key = randomBytes(24).toString("base64url");
    const env: Record<string, string | undefined> = { ...(deps.env ?? process.env), IMPEX_PET_PARENT: String(process.pid), IMPEX_PET_PIPE: openLink(key), IMPEX_PET_KEY: key };
    delete env.ELECTRON_RUN_AS_NODE; // set, it would make electron.exe a plain Node and no window would appear
    let c: ChildProcess;
    try {
      c = spawn(exe, [deps.appDir ?? PET_APP_DIR], { stdio: "ignore", env, windowsHide: false });
    } catch (e) {
      closeLink();
      log("pet_failed", { detail: e instanceof Error ? e.message : String(e) });
      return "Electron could not start.";
    }
    child = c;
    c.on("error", (e) => log("pet_failed", { detail: e.message }));
    c.on("exit", (code) => {
      if (child === c) { child = undefined; closeLink(); }
      // A crash brings it back (a few times); "Remove pet" or IMPEX stopping does not.
      if (!stopping && code !== 0 && petEnabled(deps.dataDir) && crashes < MAX_CRASH_RESTARTS) {
        crashes++;
        log("pet_crashed", { code });
        setTimeout(() => { if (!stopping && !child && petEnabled(deps.dataDir)) launch(); }, 3_000).unref();
      }
    });
    log("pet_started");
    return "Electron is back on your screen.";
  };

  const stop = () => {
    stopping = true;
    const c = child;
    child = undefined;
    send({ cmd: "quit" });
    closeLink();
    if (!c) return;
    setTimeout(() => { try { c.kill(); } catch { /* gone */ } }, 1_500).unref();
  };

  return {
    running: () => child !== undefined,
    show() {
      setPetEnabled(deps.dataDir, true);
      crashes = 0;
      if (child) {
        send({ cmd: "show" });
        return "Electron is already out; I waved it over.";
      }
      return launch();
    },
    hide() {
      setPetEnabled(deps.dataDir, false);
      const was = child !== undefined;
      stop();
      return was ? "Electron is put away. Say \"bring back electron\" to see it again." : "Electron was already put away.";
    },
    stop,
    status: () => `${child ? "Electron is on your screen" : "Electron is not on screen"}; it is turned ${petEnabled(deps.dataDir) ? "on" : "off (removed)"}.`,
  };
}

/** At IMPEX's start: on the PC only, put the pet on screen unless Michael removed it. */
export function startPet(deps: PetDeps): Pet | undefined {
  if (deps.platform !== "win32") return undefined;
  const pet = createPet(deps);
  if (petEnabled(deps.dataDir)) pet.show();
  return pet;
}
