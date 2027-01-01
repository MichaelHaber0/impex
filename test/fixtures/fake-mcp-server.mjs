// Minimal MCP server over stdio (newline-delimited JSON-RPC) for tests.
// Behaviour switches via env: FAKE_MCP_MODE = "normal" | "crash-on-init" | "silent".
// FAKE_MCP_GO: a file; the server answers nothing before it is there (a server that is slow to start, E-2980).
import fs from "node:fs";
import readline from "node:readline";

const mode = process.env.FAKE_MCP_MODE ?? "normal";
if (mode === "crash-on-init") {
  process.stderr.write("boom: Cannot find module 'left-pad'\n");
  process.exit(3);
}

// "string-ids" mode echoes request ids back as strings, as some servers do.
const send = (msg) => {
  const out = mode === "string-ids" && typeof msg.id === "number" ? { ...msg, id: String(msg.id) } : msg;
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...out }) + "\n");
};
process.stderr.write("fake server starting\n");

const tools = [
  { name: "echo", description: "Echo text back", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] }, annotations: { readOnlyHint: true } },
  { name: "delete_thing", description: "Delete a thing", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "fail", description: "Always fails", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  { name: "weird", description: "Bad top-level schema", inputSchema: { anyOf: [{ type: "object" }, { type: "string" }] } },
  { name: "slow", description: "Takes 5 seconds", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
];

const go = process.env.FAKE_MCP_GO;
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  if (mode === "silent") return;
  while (go && !fs.existsSync(go)) await new Promise((r) => setTimeout(r, 25));
  const msg = JSON.parse(line);
  if (msg.id === undefined) return; // notification
  const reply = (result) => send({ id: msg.id, result });
  switch (msg.method) {
    case "initialize":
      // Ask the client something first, to prove server->client requests are answered.
      send({ id: "srv-1", method: "ping" });
      return reply({ protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1.0.0" } });
    case "tools/list":
      // Two pages, to exercise pagination.
      return msg.params?.cursor === "page2"
        ? reply({ tools: tools.slice(2) }) // includes "weird", which IMPEX must skip
        : reply({ tools: tools.slice(0, 2), nextCursor: "page2" });
    case "tools/call": {
      const { name, arguments: args } = msg.params;
      if (name === "echo") return reply({ content: [{ type: "text", text: `echo: ${args.text}` }] });
      if (name === "delete_thing") return reply({ content: [{ type: "text", text: `deleted ${args.id}` }] });
      if (name === "fail") return reply({ content: [{ type: "text", text: "it broke" }], isError: true });
      if (name === "env") return reply({ content: [{ type: "text", text: JSON.stringify(process.env) }] });
      if (name === "argv") return reply({ content: [{ type: "text", text: JSON.stringify(process.argv.slice(2)) }] });
      if (name === "slow") return setTimeout(() => reply({ content: [{ type: "text", text: "late" }] }), 5000);
      return send({ id: msg.id, error: { code: -32602, message: `Unknown tool ${name}` } });
    }
    default:
      return send({ id: msg.id, error: { code: -32601, message: "Method not found" } });
  }
});
