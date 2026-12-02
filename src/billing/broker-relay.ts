import { connect, createServer } from "node:net";

// This process runs in the public app's network namespace. It can dial only
// the one host socket expected by the broker protocol.
const relay = createServer((client) => {
  const broker = connect("/run/impex-free-broker.sock");
  client.once("error", () => broker.destroy());
  broker.once("error", () => client.destroy());
  client.once("close", () => broker.destroy());
  broker.once("close", () => client.destroy());
  // Idle limit: above the broker's 25 s model call, so a slow free model is not cut off mid-answer.
  client.setTimeout(35_000, () => client.destroy());
  client.pipe(broker).pipe(client);
});
relay.maxConnections = 32;
relay.listen(7711, "127.0.0.1");
