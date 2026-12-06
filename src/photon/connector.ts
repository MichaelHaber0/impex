import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { Photon } from "@photon-ai/api";
import { z } from "zod";
import type { SecretVault } from "../secrets/vault.ts";
import type { RecordPhotonReceipt } from "./receipts.ts";
import { photonWebhook } from "./webhook.ts";

const entry = "photon.imessage";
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
  binding: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});

export function createPhotonConnector(vault: Pick<SecretVault, "state" | "get" | "put" | "remove">, recordReceipt: RecordPhotonReceipt, request = globalThis.fetch, now = Date.now) {
  let revision = 0;
  function read() {
    if (vault.state() !== "unlocked") return;
    const saved = vault.get(entry);
    if (!saved) return;
    return stored.parse(JSON.parse(saved));
  }

  return {
    status() {
      if (vault.state() !== "unlocked") return { state: "vault-locked" };
      const record = read();
      if (!record) return { state: "disconnected" };
      const state = record.pairedAt && record.binding ? "paired" : (record.challenge?.expiresAt ?? 0) > now() ? "awaiting-message" : "expired";
      return { state, projectId: record.projectId, outbound: "blocked-by-zero-cost-policy" };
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
      let page;
      try {
        page = await client.projects.platforms.imessage.assignments.list({
          path: { projectId: input.projectId }, query: { pageSize: 26 },
        });
      } catch {
        throw new Error("Could not read Photon shared-line assignments. Check the project and the key's platforms:read permission.");
      }
      const assignments = page.assignments;
      if (!Array.isArray(assignments) || assignments.length > 25 || page.nextPageToken) {
        throw new Error("Could not verify that the Photon project has at most 25 active assignments.");
      }
      const matches = assignments.filter((a) =>
        a.projectId === input.projectId && a.platform === "imessage" && a.handle === input.ownerPhone && !a.releasedAt);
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
      if (record.binding) {
        if (record.binding === binding) recordReceipt(binding, event.eventId, event.messageId, now());
        return 204;
      }
      if (event.content.type !== "text" || !record.challenge || record.challenge.expiresAt <= now()) return 204;
      const digest = Buffer.from(tokenDigest(event.content.text), "hex");
      if (!timingSafeEqual(digest, Buffer.from(record.challenge.digest, "hex"))) return 204;
      // A single vault write consumes the token. If the receipt write fails, a retry uses the paired branch.
      const { challenge: _, ...configuration } = record;
      vault.put(entry, JSON.stringify({ ...configuration, pairedAt: now(), binding }));
      recordReceipt(binding, event.eventId, event.messageId, now());
      return 204;
    },
  };
}
