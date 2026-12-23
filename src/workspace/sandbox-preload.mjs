// Loaded with --import before the workspace's own code in the `node-permission` sandbox (ADR-0093). Node's permission
// model confines files, child processes, workers, addons and the inspector, but not the network, so this closes the
// network entry points; each is replaced by a non-writable, non-configurable property, so the code that runs next can
// neither call nor restore the original. Plain JavaScript: it runs inside the sandboxed process.
import childProcess from "node:child_process";
import dgram from "node:dgram";
import dns from "node:dns";
import dnsPromises from "node:dns/promises";
import Module, { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import os from "node:os";
import { fileURLToPath } from "node:url";
import v8 from "node:v8";

const refusal = (what) => Object.assign(new Error(`${what} is not allowed in this workspace sandbox.`), { code: "ERR_ACCESS_DENIED" });
const lock = (obj, key, what, tried) => {
  if (!obj) return;
  // Enumerable as before: a program that only imports a closed function must still load.
  const enumerable = Object.getOwnPropertyDescriptor(obj, key)?.enumerable ?? false;
  Object.defineProperty(obj, key, { value: function denied() { tried?.(); throw refusal(what); }, writable: false, configurable: false, enumerable });
};

lock(net.Socket.prototype, "connect", "Network access");
lock(net.Server.prototype, "listen", "Opening a network port");
for (const k of ["send", "bind", "connect", "addMembership", "addSourceSpecificMembership"]) lock(dgram.Socket.prototype, k, "Network access"); // joining a group sends a packet too
// Every way to ask a name server, found by name rather than listed: a question carries text out, and setServers says to whom (E-1437).
const ASKS = /^(?:lookup|resolve|reverse|setServers)/;
const prototypes = (C) => { const out = []; for (let p = C?.prototype; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) out.push(p); return out; };
for (const obj of [dns, dns.promises, dnsPromises, ...prototypes(dns.Resolver), ...prototypes(dns.promises.Resolver)]) {
  for (const k of Object.getOwnPropertyNames(obj)) if (ASKS.test(k) && Object.getOwnPropertyDescriptor(obj, k)?.configurable) lock(obj, k, "Name lookup");
}
// The same doors one floor lower: the objects behind a socket can be reached from public ones (a server's handle, a datagram
// socket's state, a resolver's), and with them a program could connect and send without any function closed above (E-1437).
const reach = (get) => { try { const h = get(); const own = h && Object.getPrototypeOf(h); try { h?.close?.(); } catch { /* it was never opened */ } return own; } catch { return undefined; } };
const raw = [
  reach(() => net._createServerHandle?.("127.0.0.1", 0, 4)), // TCP
  process.stdout._handle && Object.getPrototypeOf(process.stdout._handle), // a pipe: named pipes and Unix sockets of other programs
  reach(() => { const s = dgram.createSocket("udp4"); return s[Object.getOwnPropertySymbols(s).find((x) => String(x).includes("state"))].handle; }),
  reach(() => new dns.Resolver()._handle),
];
const OPENS = /^(?:connect|bind|listen|send|recvStart|query|getHostBy|setServers|setLocalAddress|add\w*Membership)/; // not `open`: it only wraps stdin and stderr
for (const p of raw) if (p) for (const k of Object.getOwnPropertyNames(p)) if (OPENS.test(k)) lock(p, k, "Network access");
for (const k of ["_createServerHandle", "_listen2"]) { if (net[k]) lock(net, k, "Opening a network port"); if (net.Server.prototype[k]) lock(net.Server.prototype, k, "Opening a network port"); }
for (const k of ["kill", "_kill", "_debugProcess", "_debugEnd", "execve"]) if (process[k]) lock(process, k, "Signalling other processes");
lock(os, "userInfo", "Reading the host account");
lock(os, "networkInterfaces", "Reading the host network");
if (process.report) { // a report lists them too, whether it is read, written to a file or left by a crash
  process.report.excludeNetwork = true;
  Object.defineProperty(process.report, "excludeNetwork", { value: true, writable: false, configurable: false });
}
lock(v8, "setFlagsFromString", "Changing the engine");

// Looking for a module looks at any path, and opens the package.json near it, without asking the permission model. That tells what
// is on this computer, and on Windows a path like \\host\share calls another computer, by a name the program chose (E-1437).
// Nothing outside the project can be loaded anyway: for require it is not there, and import refuses it.
const readable = (file) => process.permission.has("fs.read", file);
if (process.permission) {
  const look = Module._stat, warn = process.emitWarning;
  process.emitWarning = () => {}; // setting it says "experimental feature" in every run
  Module._stat = (file) => (readable(file) ? look(file) : -2);
  process.emitWarning = warn;
  Object.defineProperty(Module, "_stat", { get: () => undefined, set: undefined, configurable: false });
  const outside = (url) => { try { return url.protocol === "file:" && !readable(fileURLToPath(url)); } catch { return true; } };
  Module.registerHooks({
    resolve(specifier, context, next) {
      if (context.conditions.includes("require")) return next(specifier, context); // asked through _stat
      const from = context.parentURL;
      if ((from && outside(new URL(from))) || (URL.canParse(specifier, from) && outside(new URL(specifier, from)))) throw refusal(`Loading ${specifier} from outside the project`);
      return next(specifier, context);
    },
  });
  for (const k of ["registerHooks", "findPackageJSON"]) lock(Module, k, "Changing how modules are found");
}

// The permission model refuses child processes by itself. What it cannot do is tell: a test that starts the program it tests
// often catches the error, and all that is left to see is an empty output (E-1438). So the refusal is said when the run ends.
const started = new Map();
for (const k of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
  lock(childProcess, k, "Starting another program", () => started.set(k, (started.get(k) ?? 0) + 1));
}
process.on("exit", () => {
  if (!started.size) return;
  const times = [...started.values()].reduce((a, b) => a + b, 0);
  process.stderr.write(`\n[sandbox] This code tried to start another program ${times} time${times === 1 ? "" : "s"} (${[...started.keys()].map((k) => `child_process.${k}`).join(", ")}). ` +
    "The sandbox never does that, not even for node itself, so a test that starts the program it tests always fails here. " +
    "In the test, import the file and call its functions (export them, and run the command line only when the file is started directly); to try the program itself, run it with workspace_run kind node.\n");
});

// Named imports ("import { lookup } from 'node:dns'") are copies made when a module is first loaded: without this they stay open.
syncBuiltinESMExports();

// A memory ceiling for code that keeps the event loop free; the host also watches the process from outside. When the host was killed,
// this process gets another parent: nobody waits for the result any more, and nobody would end it (E-1708).
const limit = Number(process.env.IMPEX_SANDBOX_RSS_MB) * 1024 * 1024, host = process.platform === "win32" ? 0 : Number(process.env.IMPEX_SANDBOX_PARENT);
if (limit > 0) {
  const timer = setInterval(() => {
    if (host && process.ppid !== host) process.exit(1);
    if (process.memoryUsage.rss() > limit) {
      process.stderr.write(`\n[sandbox] memory limit of ${process.env.IMPEX_SANDBOX_RSS_MB} MB reached\n`);
      process.exit(137);
    }
  }, 100);
  timer.unref();
}
