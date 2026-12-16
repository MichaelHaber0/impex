// The public iMessage line assembled (ADR-0283, E-213): the seat and pairing module (imessage.ts, the ADR-0112 pilot
// brought into git) and the conversation layer for active lines (imessage-os.ts), joined to the public platform.
// index.ts and the tests build it the same way, so the wiring itself is tested.
import { createIMessagePilot, type PilotMode } from "./imessage.ts";
import { createPublicIMessage } from "./imessage-os.ts";
import { defaultContactCard } from "./contact-card.ts";
import type { Accounts } from "./accounts.ts";
import type { createPlatform } from "./platform.ts";

export interface IMessageLineOptions {
  mode: PilotMode;
  projectId: string;
  apiKey: string;
  webhookSecret: string;
  capacity?: number;
  testHandles?: readonly string[];
  accounts: Accounts;
  platform: Pick<ReturnType<typeof createPlatform>, "store" | "jobs" | "chat" | "control" | "hooks">;
  /** The conversation layer's own SQLite file (receipts, inbox, outbox, routes). */
  dbFile: string;
  /** The website named on IMPEX's contact card. */
  cardUrl: string;
  request?: typeof fetch;
  now?: () => number;
  log?: (event: string, data?: Record<string, unknown>) => void;
  /** Overrides for the conversation layer (tests: quiet windows, inbound caps). */
  layer?: Pick<Parameters<typeof createPublicIMessage>[0], "inboundLimits" | "contactCard">;
}

export function createIMessageLine(o: IMessageLineOptions) {
  const log = o.log ?? (() => {});
  const { platform } = o;
  // Declared before the pilot: its hooks call into the layer, which is made right after.
  let imessageOs: ReturnType<typeof createPublicIMessage> | undefined;
  const imessage = createIMessagePilot({
    config: { mode: o.mode, projectId: o.projectId, apiKey: o.apiKey, webhookSecret: o.webhookSecret, ...(o.capacity ? { capacity: o.capacity } : {}), ...(o.testHandles ? { testHandles: o.testHandles } : {}) },
    accounts: o.accounts, store: platform.store, jobs: platform.jobs, chat: platform.chat, control: platform.control,
    ...(o.request ? { request: o.request } : {}), ...(o.now ? { now: o.now } : {}), log: (event) => log(event),
    onForget: (account) => { imessageOs?.forget(account); },
    onPaired: (sender, account) => {
      void imessageOs?.introduce(sender, account).catch((e: unknown) => log("public_imessage_card_failed", { status: String((e as { status?: unknown })?.status ?? "no_answer") }));
    },
  });
  imessageOs = createPublicIMessage({
    projectId: o.projectId, apiKey: o.apiKey, webhookSecrets: [o.webhookSecret], dbFile: o.dbFile,
    contactCard: o.layer?.contactCard ?? defaultContactCard({ url: o.cardUrl }),
    accountFor: (s) => imessage.accountFor(s),
    // Photos, files and voice notes are byte-checked by the layer and handed to the turn (ADR-0170); files it returns are sent.
    acceptsAttachments: true,
    turn: async (account, text, signal, input) => {
      const conversation = imessage.conversation(account);
      if (!conversation) throw new Error("This line has no active conversation.");
      // E-450: an inline reply's quoted message goes as `quoted`, never inside the person's own words.
      return platform.chat.turn(account, conversation, text, { signal, ...(input ? { attachments: input.attachments } : {}), ...(input?.quoted ? { quoted: input.quoted } : {}) });
    },
    ...(o.layer?.inboundLimits ? { inboundLimits: o.layer.inboundLimits } : {}),
    ...(o.request ? { request: o.request } : {}), ...(o.now ? { now: o.now } : {}), log,
  });
  // Due reminders go to the account's own iMessage chat; a deleted account's line rows go with it (E-452).
  const layer = imessageOs;
  platform.hooks.deliver = (account, text) => layer.deliver(account, text);
  platform.hooks.accountDeleted = (account) => { layer.forget(account); };
  return { imessage, imessageOs: layer, close() { layer.close(); imessage.close(); } };
}
