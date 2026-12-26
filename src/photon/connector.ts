import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { Photon } from "@photon-ai/api";
import { z } from "zod";
import type { Heard } from "../override/safeword.ts";
import type { SecretVault } from "../secrets/vault.ts";
import type { RecordPhotonReceipt } from "./receipts.ts";
import { photonWebhook } from "./webhook.ts";

const entry = "photon.imessage";
const providerId = z.string().regex(/^pho_[A-Za-z0-9_-]{1,120}$/);
const phone = z.string().regex(/^\+[1-9][0-9]{1,14}$/);
const tokenDigest = (text: string) => createHash("sha256").update(text).digest("hex");

export const photonSetup = z.object({
  projectId: z.string().regex(/^pho_prj_[a-zA-Z0-9_-]{1,120}$/),
  ownerPhone: phone,
  apiKey: z.string().min(16).max(512).regex(/^[\x21-\x7e]+$/),
  webhookSecret: z.string().min(28).max(512),
}).strict();

const stored = photonSetup.extend({
  linePhone: phone,
  challenge: z.object({ digest: z.string().regex(/^[a-f0-9]{64}$/), expiresAt: z.number() }).optional(),
  pairedAt: z.number().optional(),
  destination: z.object({ spaceId: providerId, lineId: providerId }).optional(),
  binding: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});

/** What to tell him about a text with his safeword, and whether it was the word alone and opened full access. */
export interface SafewordAnswer { text?: string | undefined; opened: boolean; at: number }

/** `hear`: his safeword (ADR-0404), taken out of a text before it is written down anywhere. */
export function createPhotonConnector(vault: Pick<SecretVault, "state" | "get" | "put" | "remove">, recordReceipt: RecordPhotonReceipt, request = globalThis.fetch, now = Date.now, hear?: (text: string) => Heard) {
  let revision = 0;
  const answers = new Map<string, SafewordAnswer>();
  function read() {
    if (vault.state() !== "unlocked") return;
    const saved = vault.get(entry);
    if (!saved) return;
    return stored.parse(JSON.parse(saved));
  }

  const chatId = (record: z.infer<typeof stored>) => record.binding && record.pairedAt
    ? tokenDigest(JSON.stringify([record.binding, record.pairedAt])) : undefined;

  return {
    currentChat() { const record = read(); return record ? chatId(record) : undefined; },

    /** What to tell him about this text with his safeword; undefined when IMPEX restarted since. */
    safewordAnswer(messageId: string): SafewordAnswer | undefined {
      const a = answers.get(messageId);
      answers.delete(messageId);
      return a;
    },

    /** When the owner's phone was paired (ms), for the one welcome text. */
    pairedAt() { return read()?.pairedAt; },

    destination(chat: string) {
      const record = read();
      if (!record?.destination || chatId(record) !== chat) return;
      return { projectId: record.projectId, apiKey: record.apiKey, ...record.destination };
    },

    status() {
      if (vault.state() !== "unlocked") return { state: "vault-locked" };
      const record = read();
      if (!record) return { state: "disconnected" };
      const state = record.pairedAt && record.binding ? "paired" : (record.challenge?.expiresAt ?? 0) > now() ? "awaiting-message" : "expired";
      return { state, projectId: record.projectId, outbound: state === "paired" ? "enabled" : "unpaired" };
    },

    async configure(input: z.infer<typeof photonSetup>) {
      if (vault.state() !== "unlocked") throw new Error("Unlock the IMPEX vault first.");
      photonWebhook(input.projectId, [input.webhookSecret]);
      const version = ++revision;
      const expectedPath = `/v1/projects/${input.projectId}/platforms/imessage/assignments`;
      const client = new Photon({
        baseUrl: "https://api.photon.codes",
        headers: { Authorization: `Bearer ${input.apiKey}`, "Photon-Version": "2026-07-01" },
        fetch: (resource, init) => {
          const outgoing = new Request(resource, init);
          const url = new URL(outgoing.url);
          if (outgoing.method !== "GET" || url.origin !== "https://api.photon.codes" || url.pathname !== expectedPath) {
            throw new Error("Photon setup can only read shared-line assignments.");
          }
          return request(outgoing, { redirect: "error" });
        },
        retry: false,
        timeoutMs: 10_000,
      });
      let cursor: string | undefined;
      const seen = new Set<string>();
      const matches: { assignedPhoneNumber: string }[] = [];
      try {
        do {
          const page = await client.projects.platforms.imessage.assignments.list({
            path: { projectId: input.projectId }, query: { pageSize: 100, ...(cursor ? { pageToken: cursor } : {}) },
          });
          if (!Array.isArray(page.assignments)) throw new Error("Invalid assignment list.");
          matches.push(...page.assignments.filter((a) =>
            a.projectId === input.projectId && a.platform === "imessage" && a.handle === input.ownerPhone && !a.releasedAt));
          cursor = page.nextPageToken;
          if (cursor && (seen.has(cursor) || seen.size >= 49)) throw new Error("Incomplete assignment list.");
          if (cursor) seen.add(cursor);
        } while (cursor);
      } catch {
        throw new Error("Could not read Photon shared-line assignments. Check the project and the key's platforms:read permission.");
      }
      const number = phone.safeParse(matches[0]?.assignedPhoneNumber);
      if (matches.length !== 1 || !number.success || number.data === input.ownerPhone) {
        throw new Error("Create a shared iMessage assignment for your phone in Photon, then try again.");
      }
      if (version !== revision || vault.state() !== "unlocked") throw new Error("Photon setup changed. Try again.");
      const message = `Connect IMPEX ${randomBytes(24).toString("base64url")}`;
      vault.put(entry, JSON.stringify({
        ...input, linePhone: number.data, challenge: { digest: tokenDigest(message), expiresAt: now() + 10 * 60_000 },
      }));
      return { number: number.data, message, url: `sms:${number.data}&body=${encodeURIComponent(message)}` };
    },

    disconnect() {
      revision++;
      if (vault.state() !== "unlocked") throw new Error("Unlock the IMPEX vault first.");
      vault.remove(entry);
    },

    ingest(bytes: Buffer, headers: IncomingHttpHeaders): number {
      if (vault.state() !== "unlocked") return 503;
      const record = read();
      if (!record) return 404;
      const event = photonWebhook(record.projectId, [record.webhookSecret])(bytes, headers);
      if (event.status === "invalid") return 400;
      if (event.status !== "message" || event.binding.senderPhone !== record.ownerPhone ||
          event.binding.linePhone !== record.linePhone) return 204;

      const { projectId, spaceId, senderId, lineId } = event.binding;
      const binding = tokenDigest(JSON.stringify([projectId, spaceId, senderId, lineId, record.ownerPhone, record.linePhone]));
      const destination = { spaceId: providerId.parse(spaceId), lineId: providerId.parse(lineId) };
      if (record.binding) {
        const chat = chatId(record);
        if (record.binding !== binding || !chat) return 204;
        if (!record.destination) vault.put(entry, JSON.stringify({ ...record, destination }));
        const heard = event.content.type === "text" ? hear?.(event.content.text) : undefined;
        const first = recordReceipt(binding, event.eventId, event.messageId, now(), {
          chat, messageId: event.messageId, content: heard ? { type: "text", text: heard.text } : event.content,
          ...(heard?.act ? { safeword: true } : {}),
          ...(event.parentMessageId ? { parentMessageId: event.parentMessageId } : {}),
        });
        // A delivery that comes twice counts once.
        if (first && heard?.act) {
          const text = heard.act();
          if (answers.size > 100) answers.delete(answers.keys().next().value!);
          answers.set(event.messageId, { text, opened: heard.alone === true, at: Date.now() });
        }
        return 204;
      }
      if (event.content.type !== "text" || !record.challenge || record.challenge.expiresAt <= now()) return 204;
      const digest = Buffer.from(tokenDigest(event.content.text), "hex");
      if (!timingSafeEqual(digest, Buffer.from(record.challenge.digest, "hex"))) return 204;
      // Record before consuming the challenge so a delivery retry can never reach the agent.
      recordReceipt(binding, event.eventId, event.messageId, now());
      const { challenge: _, ...configuration } = record;
      vault.put(entry, JSON.stringify({ ...configuration, pairedAt: now(), binding, destination }));
      return 204;
    },
  };
}
