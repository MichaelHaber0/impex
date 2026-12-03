// Inside the IMPEX namespace: 127.0.0.1:3128 -> host unix socket of the allowlist proxy (ADR-0083).
// IMPEX_RELAY_PORT / IMPEX_RELAY_SOCKET: the same relay for the fence's own, narrower proxy (3129 -> impex-egress-fence).
const net = require("node:net");
const port = Number(process.env.IMPEX_RELAY_PORT || 3128);
const socket = process.env.IMPEX_RELAY_SOCKET || "/run/impex-egress.sock";
net.createServer((c) => {
  const u = net.connect(socket);
  c.on("error", () => u.destroy()); u.on("error", () => c.destroy());
  c.pipe(u); u.pipe(c);
}).listen(port, "127.0.0.1");
