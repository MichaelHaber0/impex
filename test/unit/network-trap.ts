// Preloaded (node --import) into a child IMPEX by serve-boot.test.ts. Every attempt to leave this computer (fetch, a
// socket, a DNS lookup of anything but loopback) is written to $TRAP_LOG and refused, so a test can prove a start-up
// made no network call, and that one that tried still starts. Not a test file: the unit glob only loads *.test.ts.
import dns from "node:dns";
import fs from "node:fs";
import net from "node:net";

const log = process.env.TRAP_LOG;
const note = (what: string) => { if (log) fs.appendFileSync(log, `${what}\n`); };
const loopback = (h: string | undefined) => !h || h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "::ffff:127.0.0.1";

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const first = args[0];
  const o = typeof first === "object" && first !== null ? (first as { host?: string; port?: number; path?: string }) : { port: first as number, host: typeof args[1] === "string" ? args[1] : undefined };
  if (o.path === undefined && !loopback(o.host)) {
    note(`connect ${o.host}:${o.port}`);
    queueMicrotask(() => this.destroy(new Error(`network trap: ${o.host}`)));
    return this;
  }
  return (connect as (...a: unknown[]) => net.Socket).apply(this, args);
} as typeof net.Socket.prototype.connect;

const lookup = dns.lookup as (...a: unknown[]) => unknown;
(dns as { lookup: unknown }).lookup = function (this: unknown, host: string, ...rest: unknown[]) {
  if (loopback(host)) return lookup.call(this, host, ...rest);
  note(`lookup ${host}`);
  const cb = rest.at(-1) as (e: Error) => void;
  return queueMicrotask(() => cb(new Error(`network trap: ${host}`)));
};

const realFetch = globalThis.fetch;
globalThis.fetch = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (!loopback(url.hostname.replace(/^\[|\]$/g, ""))) {
    note(`fetch ${url.host}`);
    throw new Error(`network trap: ${url.host}`);
  }
  return realFetch(input, init);
};
