// The public iMessage line assembled (ADR-0283, E-213): the seat and pairing module (imessage.ts, the ADR-0112 pilot
// brought into git) and the conversation layer for active lines (imessage-os.ts), joined to the public platform.
// index.ts and the tests build it the same way, so the wiring itself is tested.
import { randomUUID } from "node:crypto";
import { createIMessagePilot, type PilotMode } from "./imessage.ts";
import { createPublicIMessage } from "./imessage-os.ts";
import { defaultContactCard } from "./contact-card.ts";
import type { Accounts } from "./accounts.ts";
import type { createPlatform } from "./platform.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createCallRoutes } from "../call/routes.ts";
import { createPcRelay } from "../phone/relay.ts";
import { createAppLinks } from "./app-link.ts";
import { createPublicCalls } from "./calls.ts";
import { readBody } from "./http.ts";
import { createPhones } from "./iphone.ts";
import { lineAbilities, lineHelp } from "./line-abilities.ts";
import { subkey } from "./seal.ts";
import { WorkDesk } from "./work.ts";

export interface IMessageLineOptions {
  mode: PilotMode;
  projectId: string;
  apiKey: string;
  webhookSecret: string;
  capacity?: number;
  /** Load tests only: see PilotConfig.seatCeiling. */
  seatCeiling?: number;
  testHandles?: readonly string[];
  accounts: Accounts;
  platform: Pick<ReturnType<typeof createPlatform>, "store" | "state" | "jobs" | "chat" | "modelTest" | "control" | "hooks" | "api">;
  /** The conversation layer's own SQLite file (receipts, inbox, outbox, routes). */
  dbFile: string;
  /** The website named on IMPEX's contact card. */
  cardUrl: string;
  /** This service's own HTTPS origin: "call me" gets a link to its /call page (ADR-0345). Absent: no calls. */
  callOrigin?: string;
  request?: typeof fetch;
  now?: () => number;
  log?: (event: string, data?: Record<string, unknown>) => void;
  /** Overrides for the conversation layer (tests: quiet windows, inbound caps). */
  layer?: Pick<Parameters<typeof createPublicIMessage>[0], "inboundLimits" | "contactCard" | "quietMs" | "progressMs"> & { phoneWaitMs?: number; workEveryMs?: number; encodeVoice?: (sound: Buffer) => Promise<Buffer | undefined> };
}

/**
 * Photon's answer to read marks and typing, logged (status and error code only; no ids, phones or content), as the
 * server's pilot did: these are the calls Photon changed under the line before (PR 106).
 */
export function loggingPhotonFetch(log: (line: string) => void, request: typeof fetch = globalThis.fetch): typeof fetch {
  return (async (resource: Request | string | URL, init?: RequestInit) => {
    const at = new URL(resource instanceof Request ? resource.url : String(resource)).pathname;
    let sentType = "";
    if (resource instanceof Request && resource.method === "POST" && at.endsWith("/messages")) {
      try { sentType = String((await resource.clone().json() as { content?: { type?: unknown } }).content?.type ?? ""); } catch { /* not JSON */ }
    }
    const response = await request(resource, init);
    const kind = at.endsWith("/read") || sentType === "message.read" ? "read" : at.endsWith("/typing") || sentType === "typing" ? "typing" : undefined;
    if (kind) {
      let code = "";
      if (!response.ok) { try { const j = await response.clone().json() as { error?: { code?: unknown }; code?: unknown }; code = String(j.error?.code ?? j.code ?? "").replace(/[^\w.-]/g, "").slice(0, 60); } catch { /* no body */ } }
      log(`public_imessage_${kind}_status ${response.status}${code ? " " + code : ""}`);
    }
    return response;
  }) as typeof fetch;
}

export function createIMessageLine(o: IMessageLineOptions) {
  const log = o.log ?? (() => {});
  const { platform } = o;
  // Declared before the pilot: its hooks call into the layer, which is made right after.
  let imessageOs: ReturnType<typeof createPublicIMessage> | undefined;
  const contactCard = o.layer?.contactCard ?? defaultContactCard({ url: o.cardUrl });
  const clock = o.now ? { now: o.now } : {};
  const phones = createPhones({
    state: platform.state, ...clock, ...(o.layer?.phoneWaitMs ? { waitMs: o.layer.phoneWaitMs } : {}),
    send: async (account, text) => { if (!await imessageOs?.deliver(account, text, { exact: true, origin: `iphone:${randomUUID()}` })) throw new Error("The text to the iPhone could not be sent."); },
  });
  const work = o.accounts.attach((db, key) => new WorkDesk({
    db, key, jobs: platform.jobs, state: platform.state, ...clock, log,
    step: (account, s) => s.run === "models" ? platform.modelTest.step(account, s) : platform.chat.turn(account, "", s.prompt, { signal: s.signal, background: { said: s.said, earlier: s.earlier, urls: s.urls, files: s.files } }),
    deliver: async (account, text, d) => {
      const there = await imessageOs?.deliver(account, text, d) ?? false, c = there && d.files?.length ? imessage.conversation(account) : undefined;
      if (c) platform.chat.keepMade(account, c, d.files!);
      return there;
    },
    remember: (account, text) => { const c = imessage.conversation(account); if (c) platform.store.tenant(account).addMessage(c, "assistant", text); },
    // This process normally sits near the level that holds other background work back (E-1303); one step at a time is let through up to the last one.
    allowed: () => { const s = platform.control.settings(); return !s.backgroundOff && !s.maintenance && !s.inferenceOff && platform.api.level() !== "reject"; },
  }, o.layer?.workEveryMs));
  const calls = o.callOrigin ? createPublicCalls({ origin: o.callOrigin, chat: platform.chat, line: (account) => imessageOs?.callLine(account), log, ...clock }) : undefined;
  const callRoutes = calls ? createCallRoutes({ desk: calls, voice: calls.voice, opensAMinute: 120, readBody, logger: calls.logger }) : undefined;
  const pc = o.callOrigin ? o.accounts.attach((db) => createPcRelay({ db, origin: o.callOrigin!, say: (account, text) => void imessageOs?.deliver(account, text).catch(() => log("public_pc_word_failed")), log, ...clock })) : undefined;
  // The person's own IMPEX app (ADR-0519): its reminders go into its owner's chat and nowhere else.
  const apps = o.callOrigin ? o.accounts.attach((db) => createAppLinks({
    db, log, ...clock,
    send: async (account, text, origin) => imessageOs?.sendFrom(account, text, origin),
    states: (account, origin) => imessageOs?.statesOf(account, origin),
    ownsPhone: (account, phone) => imessage.ownsPhone(account, phone),
  })) : undefined;
  const abilities = lineAbilities({
    ...(pc ? { pc } : {}), ...(apps ? { app: apps } : {}), state: platform.state, chat: platform.chat, work, modelTest: platform.modelTest, ...(calls ? { calls } : {}), ...(o.layer?.encodeVoice ? { encode: o.layer.encodeVoice } : {}),
    background: async (account, choice) => await imessageOs?.background(account, choice) ?? false,
  });
  platform.chat.phones = phones;
  platform.chat.work = work;
  platform.chat.modelTest = platform.modelTest;
  platform.chat.calls = Boolean(calls);
  platform.chat.site = o.cardUrl;
  // The chat first: an ending call texts what was not heard, and somebody who sent STOP gets nothing after the goodbye (E-1516).
  const forget = (account: string) => { imessageOs?.forget(account); calls?.forget(account); pc?.forget(account); apps?.forget(account); platform.chat.recent.forget(account); work.forget(account); phones.forget(account); };
  const imessage = createIMessagePilot({
    config: { mode: o.mode, projectId: o.projectId, apiKey: o.apiKey, webhookSecret: o.webhookSecret, ...(o.capacity ? { capacity: o.capacity } : {}), ...(o.seatCeiling ? { seatCeiling: o.seatCeiling } : {}), ...(o.testHandles ? { testHandles: o.testHandles } : {}) },
    accounts: o.accounts, store: platform.store, jobs: platform.jobs, chat: platform.chat, control: platform.control,
    ...(o.request ? { request: o.request } : {}), ...(o.now ? { now: o.now } : {}), log: (event) => log(event),
    onForget: forget, ...(contactCard.welcome ? { greeting: [contactCard.welcome, "[IMPEX's picture and contact card]", contactCard.howTo].filter(Boolean).join("\n\n") } : {}),
    help: () => lineHelp({ calls: Boolean(calls), voice: platform.chat.lineVoice.speechEngine() !== undefined }),
    onPaired: (sender, account) => {
      void imessageOs?.introduce(sender, account).catch((e: unknown) => log("public_imessage_card_failed", { status: String((e as { status?: unknown })?.status ?? "no_answer") }));
    },
  });
  imessageOs = createPublicIMessage({
    projectId: o.projectId, apiKey: o.apiKey, webhookSecrets: [o.webhookSecret], dbFile: o.dbFile, key: o.accounts.attach((_db, key) => subkey(key, "imessage-line")),
    contactCard,
    accountFor: (s) => imessage.accountFor(s),
    // Photos, files and voice notes are byte-checked by the layer and handed to the turn (ADR-0170); files it returns are sent.
    acceptsAttachments: true,
    turn: async (account, text, signal, input) => {
      const conversation = imessage.conversation(account);
      if (!conversation) throw new Error("This line has no active conversation.");
      // E-450: an inline reply's quoted message goes as `quoted`, never inside the person's own words.
      return abilities.answer(account, text, signal, input, (voice) => platform.chat.turn(account, conversation, text, { signal, ...(voice ? { voice } : {}), ...(input?.onStep ? { onStep: input.onStep } : {}), ...(input ? { attachments: input.attachments } : {}), ...(input?.quoted ? { quoted: input.quoted } : {}), ...(input?.patienceMs ? { patienceMs: input.patienceMs } : {}), ...(input?.read ? { read: input.read } : {}),
        // A text nobody can answer now is kept and asked again (E-1443); on a call the person hears it at once instead.
        ...(input?.spoken ? {} : { keep: true }), ...(input?.waited ? { waited: input.waited } : {}), ...(input?.unseen ? { unseen: true } : {}) }));
    },
    ready: (account, since, vision) => platform.chat.notBefore(account, since, vision),
    intercept: async (account, text, _signal, on) => {
      const x = await abilities.intercept(account, text, on), conversation = x.reply && imessage.conversation(account);
      if (conversation) platform.store.tenant(account).addExchange(conversation, text, x.reply!.replace(/https:\/\/\S+\/call(?:\/pc)?#\S+/g, "[a link that opens the call]"), o.now?.());
      return x;
    },
    working: (account) => work.working(account),
    take: (account, text) => phones.take(account, text),
    ...(o.layer?.quietMs ? { quietMs: o.layer.quietMs } : {}), ...(o.layer?.progressMs ? { progressMs: o.layer.progressMs } : {}), ...(o.layer?.inboundLimits ? { inboundLimits: o.layer.inboundLimits } : {}),
    request: loggingPhotonFetch((line) => log(line), o.request), ...(o.now ? { now: o.now } : {}), log,
  });
  // Due reminders go to the account's own iMessage chat; a deleted account's line rows go with it (E-452).
  const layer = imessageOs;
  platform.hooks.deliver = (account, text) => layer.deliver(account, text);
  platform.hooks.accountDeleted = forget;
  platform.chat.forgotten = (account, says) => layer.forgot(account, says);
  platform.chat.likelyZone = (account) => imessage.likelyZone(account);
  return {
    imessage, imessageOs: layer, work, ...(calls ? { calls } : {}), ...(pc ? { pc } : {}), ...(apps ? { apps } : {}),
    /** The pages under /call: the person's own PC, and a call with IMPEX. `source`: the client's address. */
    ...(callRoutes ? { callRoutes: async (req: IncomingMessage, res: ServerResponse, url: URL, source: string) => await apps?.http(req, res, url, source) || await pc?.http(req, res, url, source) || callRoutes(req, res, url) } : {}),
    /** Before the web server closes: an open call page would keep it from ever closing, and what a caller has not heard is texted. */
    hangUp() { calls?.close(); pc?.close(); apps?.close(); work.close(); },
    close() { calls?.close(); pc?.close(); apps?.close(); work.close(); layer.close(); imessage.close(); },
  };
}
