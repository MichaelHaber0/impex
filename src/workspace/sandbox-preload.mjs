// Loaded with --import before the workspace's own code in the `node-permission` sandbox (ADR-0093). Node's permission
// model confines files, child processes, workers, addons and the inspector, but not the network, so this closes the
// network entry points; each is replaced by a non-writable, non-configurable property, so the code that runs next can
// neither call nor restore the original. Plain JavaScript: it runs inside the sandboxed process.
import dgram from "node:dgram";
import dns from "node:dns";
import net from "node:net";
import os from "node:os";

const denied = (what) => function denied() {
  const e = new Error(`${what} is not allowed in this workspace sandbox.`);
  e.code = "ERR_ACCESS_DENIED";
  throw e;
};
const lock = (obj, key, what) => {
  if (!obj) return;
  Object.defineProperty(obj, key, { value: denied(what), writable: false, configurable: false, enumerable: false });
};

lock(net.Socket.prototype, "connect", "Network access");
lock(net.Server.prototype, "listen", "Opening a network port");
for (const k of ["send", "bind", "connect"]) lock(dgram.Socket.prototype, k, "Network access");
for (const k of ["lookup", "lookupService", "resolve", "resolve4", "resolve6", "resolveAny", "resolveCaa", "resolveCname", "resolveMx", "resolveNaptr", "resolveNs", "resolvePtr", "resolveSoa", "resolveSrv", "resolveTxt", "reverse"]) {
  if (typeof dns[k] === "function") lock(dns, k, "Name lookup");
  if (typeof dns.promises[k] === "function") lock(dns.promises, k, "Name lookup");
}
for (const k of ["resolve", "resolve4", "resolve6", "reverse"]) {
  lock(dns.Resolver.prototype, k, "Name lookup");
  lock(dns.promises.Resolver.prototype, k, "Name lookup");
}
lock(process, "kill", "Signalling other processes");
lock(os, "userInfo", "Reading the host account");
lock(os, "networkInterfaces", "Reading the host network");

// A memory ceiling for code that keeps the event loop free; the host also watches the process from outside.
const limit = Number(process.env.IMPEX_SANDBOX_RSS_MB) * 1024 * 1024;
if (limit > 0) {
  const timer = setInterval(() => {
    if (process.memoryUsage.rss() > limit) {
      process.stderr.write(`\n[sandbox] memory limit of ${process.env.IMPEX_SANDBOX_RSS_MB} MB reached\n`);
      process.exit(137);
    }
  }, 100);
  timer.unref();
}
