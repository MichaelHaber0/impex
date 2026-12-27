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
import { besideCard } from "../../src/shared/reply-files.ts";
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

test("on iMessage a download is the file itself, so its name stays and its address goes", () => {
  assert.equal(toPlainText(`Splits a bill for you.\n\n[Split the Bill.shortcut](${link(1)})\n\nTap the file.`), "Splits a bill for you.\n\nSplit the Bill.shortcut\n\nTap the file.");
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
  const { hub, sent, dataDir } = chat(t, [bake("a", "Split the Bill", "10%"), bake("b", "Split the Bill", "15%"), { reply: "Here you go." }], (out) => ({
    sendArtifact: async (_c, id) => void out.push(`file ${readArtifact(dataDir, id)!.name} = ${readArtifact(dataDir, id)!.bytes}`),
  }));
  hub.onMessage("me", "bake me one");
  await hub.idle();
  assert.deepEqual(sent, ["Here you go.\n\nSplit the Bill: it works out 15%.\nTap the file, then Add Shortcut.", "file Split the Bill.shortcut = 15%"]);
});

test("words the model wrote into its answer already are not said twice", async (t) => {
  const { hub, sent } = chat(t, [bake("a", "Split the Bill", "10%"), { reply: "Here you go.\nSplit the Bill: it works out 10%.\nTap the file, then Add Shortcut." }], () => ({ sendArtifact: async () => {} }));
  hub.onMessage("me", "bake me one");
  await hub.idle();
  assert.deepEqual(sent, ["Here you go.\n\nSplit the Bill: it works out 10%.\nTap the file, then Add Shortcut."]);
});

const BITCOIN = "Bitcoin Price: Looks up the current bitcoin price and shows it to you.\nTap the file, then Add Shortcut. (If it opens as a file: Share, then Shortcuts.)\nIt loads data from api.coingecko.com. Your iPhone asks the first time: allow it.\nStart it with a tap, or say \"Siri, bitcoin price\".";
const LOW_POWER = "Low Power at 20 Percent: Turn on Low Power Mode automatically when battery drops to 20% or below.\nTap the file, then Add Shortcut. (If it opens as a file: Share, then Shortcuts.)\nTo make it run when your battery falls below 20%: open it in Shortcuts, tap Edit, then Automation, and choose Battery Level, then 20%. On iOS 26 or older: Automation tab, +, Battery Level, then 20%, Run Immediately, then pick \"Low Power at 20 Percent\".";
const MORNING = "Morning Weather: Reads the current weather aloud every weekday at 7 a.m.\nTap the file, then Add Shortcut. (If it opens as a file: Share, then Shortcuts.)\nIt is set to run every weekday at 7:00 AM. Apple keeps a new automation off until you allow it: open it in Shortcuts, tap Edit, then Automation, check the time and switch it on. It shows as daily: the shortcut stops by itself on the other days.\nOn iOS 26 or older: Automation tab, +, Time of Day, Run Immediately, then pick \"Morning Weather\".";
const TIMER = "Focus Timer: Starts a 25 minute timer with Do Not Disturb.\nOpen Shortcuts on your iPhone, tap +, choose \"Describe a Shortcut\" and paste this:\n```copy\nMake a shortcut named \"Focus Timer\".\nTake the time now and add 25 minutes and call it End.\nTurn Do Not Disturb on until End.\nStart a timer for 25 minutes.\n```\nThat needs an iPhone 15 Pro or newer with Apple Intelligence.\nStart it with a tap, or say \"Siri, focus timer\".";

test("what a card says stays out of the reply above it, however the model put it", () => {
  // What a real small free model wrote beside its shortcut (live runs of 2026-12-24): nearly every line came twice.
  for (const [card, reply, left] of [
    [BITCOIN, "I made \"Bitcoin Price\" — it fetches the live BTC price from CoinGecko and shows it in a popup.\n\nTap the file, then Add Shortcut. (If it opens as a file: Share, then Shortcuts.) It loads data from api.coingecko.com, so your iPhone will ask once to allow it. Start it with a tap, or say \"Siri, bitcoin price.\"", "I made \"Bitcoin Price\" — it fetches the live BTC price from CoinGecko and shows it in a popup."],
    [BITCOIN, "Made **Bitcoin Price** — tap the file, then Add Shortcut (if it opens as a file: Share → Shortcuts). It uses CoinGecko's free price feed; start it with a tap or say \"Siri, bitcoin price.\"", "Made **Bitcoin Price**. It uses CoinGecko's free price feed."],
    [LOW_POWER, "Here's your shortcut — \"Low Power at 20 Percent\": it turns on Low Power Mode when your battery hits 20%, with a notification letting you know.\n\nTap the file, then Add Shortcut (if it opens as a file: Share, then Shortcuts). Then open it in Shortcuts, tap Edit, go to Automation, and pick Battery Level → 20% → Run Immediately → choose \"Low Power at 20 Percent\".", "Here's your shortcut: it turns on Low Power Mode when your battery hits 20%, with a notification letting you know."],
    [MORNING, "Done — I made \"Morning Weather,\" a shortcut that speaks your current weather every weekday at 7 a.m. The file comes with your reply: tap it, then Add Shortcut (if it opens as a file, choose Share, then Shortcuts).\n\nOne thing to check: Apple starts automations off until you allow them, so open it in Shortcuts, tap Edit, then Automation, confirm the 7:00 a.m. weekday timing, and switch it on (on iOS 26 or older: Automation tab, +, Time of Day, Run Immediately, then pick \"Morning Weather\").", "Done."],
    [TIMER, "Here are the words for \"Describe a Shortcut\":\n\n> Make a shortcut called Focus Timer. Turn on Do Not Disturb, start a 25 minute timer.\n\nThat's the setup.", "Here are the words for \"Describe a Shortcut\":\n\nThat's the setup."],
    [TIMER, "**Focus Timer: Starts a 25 minute timer with Do Not Disturb.**\nOpen Shortcuts on your iPhone, tap +, choose \"Describe a Shortcut\" and paste this:\n```copy\nMake a shortcut named \"Focus Timer\".\nStart a timer for 25 minutes.\n```", ""],
    // One sentence that says the card's first line again, or only its name: the card is the whole answer.
    [BITCOIN, "Bitcoin Price shows the current price of bitcoin in US dollars.", ""],
    [MORNING, "Morning Weather: reads the weather aloud every weekday at 7 a.m.", ""],
    [BITCOIN, "**Bitcoin Price**", ""],
    [TIMER, "Here's your shortcut!", "Here's your shortcut!"],
    [MORNING, "Done!", "Done!"],
  ] as const) assert.equal(besideCard(reply, [card]), left);

  // What it does not say stays, and so does whatever is about something else.
  for (const reply of [
    "It asks for the coin first. Want me to add a notification when it goes above 100,000?",
    "The weather in Paris right now is 12 degrees and cloudy.",
    "Bitcoin is at 64,000 dollars at the moment.",
    "Listo, tu atajo muestra el precio de bitcoin.",
    "The shortcut stops when you are offline.\n\n```js\nconst price = 5;\n```",
    "Two things:\n- It needs the internet.\n- Prices are in dollars.",
  ]) assert.equal(besideCard(reply, [BITCOIN]), reply);
  assert.equal(besideCard("Tap the file, then Add Shortcut.", []), "Tap the file, then Add Shortcut.", "without a card nothing says it");
});

test("a chat that only takes files from disk gets the download too, under its real name", async (t) => {
  const { hub, sent } = chat(t, [bake("a", "Dana's Café", "10%"), { reply: "Done." }], (out) => ({
    sendFile: async (_c, at) => void out.push(`file ${path.basename(at)}`),
  }));
  hub.onMessage("me", "bake me one");
  await hub.idle();
  assert.deepEqual(sent, ["Done.\n\nDana's Café: it works out 10%.\nTap the file, then Add Shortcut.", "file Dana's Café.shortcut"]);
});
