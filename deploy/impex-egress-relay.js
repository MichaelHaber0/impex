// Inside the IMPEX namespace: 127.0.0.1:3128 -> host unix socket of the allowlist proxy (ADR-0083).
const net = require("node:net");
net.createServer((c) => {
  const u = net.connect("/run/impex-egress.sock");
  c.on("error", () => u.destroy()); u.on("error", () => c.destroy());
  c.pipe(u); u.pipe(c);
}).listen(3128, "127.0.0.1");
