// Preloaded (node --require) into a product's check, inside Node's permission model (E-890). The permission model has no rule for
// sockets, so this closes the doors that lead to one: TCP/TLS/HTTP/fetch (all start at net.Socket.prototype.connect), UDP,
// DNS (a name lookup is itself a way out) and server sockets. Each is replaced by a function that throws, and the property is
// made non-writable and non-configurable so the product's code cannot put the original back. It is a second line behind the
// operating system's own network namespace where that is available (Linux), and the only one on Windows and macOS (child processes and workers are already refused by the permission model).
"use strict";
const deny = (what) => function () { const e = new Error(`${what} is not allowed in a check: product checks run without a network.`); e.code = "ERR_ACCESS_DENIED"; throw e; };
const lock = (obj, key, what) => { if (obj && typeof obj[key] === "function") Object.defineProperty(obj, key, { value: deny(what), writable: false, configurable: false, enumerable: false }); };
const net = require("node:net");
for (const k of ["connect"]) lock(net.Socket.prototype, k, "a network connection");
for (const k of ["connect", "createConnection"]) lock(net, k, "a network connection");
lock(net.Server.prototype, "listen", "a listening socket");
lock(net.Server.prototype, "_listen2", "a listening socket");
lock(net, "createServer", "a listening socket");
const dgram = require("node:dgram");
for (const k of ["send", "connect", "bind"]) lock(dgram.Socket.prototype, k, "a UDP socket");
lock(dgram, "createSocket", "a UDP socket");
// The constructor too: `new dgram.Socket(...)._handle.send(...)` skips createSocket and the locked methods.
lock(dgram, "Socket", "a UDP socket");
const dns = require("node:dns");
for (const k of ["lookup", "lookupService", "resolve", "resolve4", "resolve6", "resolveAny", "resolveCaa", "resolveCname", "resolveMx", "resolveNaptr", "resolveNs", "resolvePtr", "resolveSoa", "resolveSrv", "resolveTxt", "reverse"]) {
  lock(dns, k, "a name lookup"); lock(dns.Resolver.prototype, k, "a name lookup"); lock(dns.promises, k, "a name lookup"); lock(dns.promises.Resolver.prototype, k, "a name lookup");
}
const tls = require("node:tls");
lock(tls, "connect", "a TLS connection");
const http2 = require("node:http2");
lock(http2, "connect", "an HTTP/2 connection");
