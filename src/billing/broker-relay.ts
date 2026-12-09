import { connect, createServer } from "node:net";

// This process runs in the public app's network namespace. It can dial only
// the one host socket expected by the broker protocol. The iMessage pilot's own broker instance passes its socket as
// the only argument (a fixed path under /run, set in the unit, never from a request).
const socketPath = process.argv[2] ?? "/run/impex-free-broker.sock";
if (!/^\/run\/impex-[a-z-]+\.sock$/.test(socketPath)) throw new Error("The broker socket must be /run/impex-<name>.sock.");
const relay = createServer((client) => {
  const broker = connect(socketPath);
  client.once("error", () => broker.destroy());
  broker.once("error", () => client.destroy());
  client.once("close", () => broker.destroy());
  broker.once("close", () => client.destroy());
  // Idle limit: above the broker's longest model call (110 s for a last-resort open endpoint, ADR-0175), so a slow
  // free model is not cut off mid-answer.
  client.setTimeout(125_000, () => client.destroy());
  client.pipe(broker).pipe(client);
});
relay.maxConnections = 32;
relay.listen(7711, "127.0.0.1");
