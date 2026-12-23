// How something IMPEX made reaches a chat (ADR-0384): the file under a name people read, the tool's own words under the answer,
// nothing of it read aloud, and text to copy in a message of its own. The model is FakeProvider; no network and no phone.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { z } from "zod";
import { splitCallReply } from "../../src/call/words.ts";
import { createChatHub, type ChatHubOptions } from "../../src/chat/hub.ts";
import { startHttpServer } from "../../src/http/server.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { renderReply, toPlainText } from "../../src/photon/render.ts";
import { readArtifact, storeArtifact } from "../../src/tools/builtin/artifacts.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const file = (name: string, bytes = Buffer.from("AEA1")) => ({ name, bytes, contentType: "application/octet-stream", tenant: "owner" });
const link = (n: number) => `/v1/artifacts/${String(n).repeat(8)}-0000-4000-8000-000000000000`;

test("a stored file keeps a name people read, in any language, and downloads under it", async (t) => {
  const { app, dataDir } = testApp({});
  const token = "t".repeat(32);
  const server = await startHttpServer(app, { token, port: 0 });
  t.after(() => server.close());
  for (const name of ["report.docx", "Split the Bill.shortcut", "Dana's Café.shortcut", "יומן מים.shortcut"]) {
    const kept = storeArtifact(dataDir, file(name));
    assert.equal(readArtifact(dataDir, kept.id)?.name, name);
    const got = await fetch(`http://127.0.0.1:${server.port}${kept.path}`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(got.status, 200, name);
    const says = got.headers.get("content-disposition")!;
    assert.match(says, /^attachment; filename="[\x20-\x7e]+"/);
    const full = /filename\*=UTF-8''(\S+)$/.exec(says);
    assert.equal(full ? decodeURIComponent(full[1]!) : /filename="([^"]+)"/.exec(says)![1], name);
  }
  for (const name of ["../up.shortcut", "a/b.shortcut", "a\\b.shortcut", 'say "hi".shortcut', "two\nlines.shortcut", ".hidden", " x.shortcut", "a](b).shortcut", "x".repeat(81)])
    assert.throws(() => storeArtifact(dataDir, file(name)), /name/i, name);
});

test("on iMessage a download is the file itself, so its link goes and a name inside a sentence stays", () => {
  assert.equal(toPlainText(`Splits a bill for you.\n\n[Split the Bill.shortcut](${link(1)})\n\nTap the file.`), "Splits a bill for you.\n\nTap the file.");
  assert.equal(toPlainText(`Your report is in [june.docx](${link(1)}), have a look.`), "Your report is in june.docx, have a look.");
  assert.equal(toPlainText("See [the page](https://a.example/v1/artifacts/x)."), "See the page: https://a.example/v1/artifacts/x.");
});

const COPY = "Log Water: Logs a glass of water.\nOpen Shortcuts, tap +, choose \"Describe a Shortcut\" and paste this:\n```copy\nLog 250 ml of water in Health. Then say how much I drank today.\n```\nThat needs an iPhone 15 Pro or newer.";
test("text to copy goes out as a message of its own, so a long press copies that and nothing else", () => {
  assert.deepEqual(renderReply(`Here it is.\n\n${COPY}`), { messages: [
    "Here it is.\n\nLog Water: Logs a glass of water.\nOpen Shortcuts, tap +, choose \"Describe a Shortcut\" and paste this:",
    "Log 250 ml of water in Health. Then say how much I drank today.",
    "That needs an iPhone 15 Pro or newer.",
  ] });
  assert.deepEqual(renderReply("Run this:\n```sh\nnpm start\n```\nThen open it.").messages, ["Run this:\nnpm start\nThen open it."], "any other code stays where it is");
  assert.deepEqual(renderReply("```copy\n*not bold*, __as it is__\n```").messages, ["*not bold*, __as it is__"]);
  const long = renderReply(`${COPY}\n\n${COPY.replaceAll("Water", "Coffee")}`);
  assert.equal(long.messages.length, 5, "two of them are five short messages, not a file to open");
});

test("what must be tapped or copied is texted on a call, never read aloud", () => {
  assert.deepEqual(splitCallReply(`Your shortcut is ready.\n\n[Split the Bill.shortcut](${link(1)})\n\nSplit the Bill: Works out the tip.`),
    { say: "Your shortcut is ready.", text: `[Split the Bill.shortcut](${link(1)})\n\nSplit the Bill: Works out the tip.` });
  assert.deepEqual(splitCallReply(`Here are the words for it.\n\n${COPY}`), { say: "Here are the words for it.", text: COPY });
  assert.deepEqual(splitCallReply(`It is in [june.docx](${link(1)}) now.`), { say: `It is in [june.docx](${link(1)}) now.` });
});

/** A tool that makes a file with words of its own, the way make_shortcut does. */
const maker = (dataDir: string): Tool<{ name: string; tip: string }> => ({
  name: "bake", description: "Bake a file", risk: "reversible", input: z.object({ name: z.string(), tip: z.string() }),
  async run({ name, tip }) {
    const kept = storeArtifact(dataDir, file(`${name}.shortcut`, Buffer.from(tip)));
    return { text: `Made [${name}.shortcut](${kept.path})`, artifact: { name: `${name}.shortcut`, path: kept.path }, card: { name, text: `${name}: it works out ${tip}.\nTap the file, then Add Shortcut.` } };
  },
});
const bake = (id: string, name: string, tip: string): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name: "bake", input: { name, tip } }] });

function chat(t: import("node:test").TestContext, steps: FakeStep[], options: (sent: string[]) => Partial<ChatHubOptions<string>>) {
  const { app, groq, dataDir } = testApp({ groq: steps }, { IMPEX_MODEL_ORDER: "groq", IMPEX_AUTONOMY: "auto" });
  t.after(() => app.close());
  app.tools.add([maker(dataDir)]);
  const sent: string[] = [];
  const hub = createChatHub<string>(app, { name: "test", signal: new AbortController().signal, mapFile: path.join(dataDir, "chat.json"), sendOne: async (_c, text) => void sent.push(text), ...options(sent) });
  return { app, groq, dataDir, hub, sent };
}

test("a tool's own words go out under the answer once, as they stand; a corrected one replaces the first", async (t) => {
  const { hub, sent, dataDir } = chat(t, [bake("a", "Split the Bill", "10%"), bake("b", "Split the Bill", "15%"), { reply: "It splits any bill." }], (out) => ({
    sendArtifact: async (_c, id) => void out.push(`file ${readArtifact(dataDir, id)!.name} = ${readArtifact(dataDir, id)!.bytes}`),
  }));
  hub.onMessage("me", "bake me one");
  await hub.idle();
  assert.deepEqual(sent, ["It splits any bill.\n\nSplit the Bill: it works out 15%.\nTap the file, then Add Shortcut.", "file Split the Bill.shortcut = 15%"]);
});

test("words the model wrote into its answer already are not said twice", async (t) => {
  const { hub, sent } = chat(t, [bake("a", "Split the Bill", "10%"), { reply: "Here you go.\nSplit the Bill: it works out 10%.\nTap the file, then Add Shortcut." }], () => ({ sendArtifact: async () => {} }));
  hub.onMessage("me", "bake me one");
  await hub.idle();
  assert.deepEqual(sent, ["Here you go.\nSplit the Bill: it works out 10%.\nTap the file, then Add Shortcut."]);
});

test("a chat that only takes files from disk gets the download too, under its real name", async (t) => {
  const { hub, sent } = chat(t, [bake("a", "Dana's Café", "10%"), { reply: "Done." }], (out) => ({
    sendFile: async (_c, at) => void out.push(`file ${path.basename(at)}`),
  }));
  hub.onMessage("me", "bake me one");
  await hub.idle();
  assert.deepEqual(sent, ["Done.\n\nDana's Café: it works out 10%.\nTap the file, then Add Shortcut.", "file Dana's Café.shortcut"]);
});
