// Photon Beta project webhooks. Authentication and routing validation are separate:
// a valid signature identifies Photon, never an IMPEX account.
import type { IncomingHttpHeaders } from "node:http";
import { verifyWebhook, WebhookVerificationError } from "@photon-ai/api";
import { z } from "zod";

const receipt = z.string().regex(/^pho_evt_[\w-]{1,120}$/);
const phone = z.string().regex(/^\+[1-9][0-9]{1,14}$/);
const participant = z.object({
  id: z.string().min(1),
  handle: phone,
  platform: z.literal("imessage"),
  projectId: z.string().min(1),
});
const event = z.object({
  id: receipt,
  type: z.literal("message.received"),
  data: z.object({
    projectId: z.string().min(1),
    object: z.object({
      id: z.string().min(1),
      projectId: z.string().min(1),
      platform: z.literal("imessage"),
      status: z.literal("received"),
      parentMessageId: z.string().regex(/^pho_[\w-]{1,120}$/).optional(),
      sentBy: participant.extend({ kind: z.literal("human") }),
      receivedBy: participant.extend({ kind: z.literal("agent") }),
      space: z.object({
        id: z.string().min(1),
        platform: z.literal("imessage"),
        projectId: z.string().min(1),
        kind: z.literal("direct"),
        participantIds: z.tuple([z.string(), z.string()]),
      }),
      content: z.discriminatedUnion("type", [
        z.object({ type: z.literal("text"), text: z.string().min(1) }),
        z.object({ type: z.literal("attachment"), attachmentId: z.string().min(1) }),
        z.object({ type: z.literal("voice"), attachmentId: z.string().min(1) }),
        // A read receipt: the person read the message in parentMessageId (ADR-0145).
        z.object({ type: z.literal("message.read") }),
      ]),
    }),
  }),
});

const SIGNAL_KINDS = /react|tapback|typing|receipt|deliver|edit|status|presence|sticker|update/i;

export interface PhotonBinding {
  projectId: string;
  spaceId: string;
  senderId: string;
  senderPhone: string;
  lineId: string;
  linePhone: string;
}

export function photonWebhook(projectId: string, signingSecrets: readonly string[]) {
  const secrets = [...signingSecrets];
  if (!/^pho_prj_[\w-]+$/.test(projectId) || !secrets.length || secrets.some((secret) => {
    const match = /^whsec_([A-Za-z0-9+/]+={0,2})$/.exec(secret);
    return !match || Buffer.from(match[1]!, "base64").length < 16;
  })) throw new Error("Invalid Photon webhook configuration.");

  return (bytes: Buffer, headers: IncomingHttpHeaders) => {
    const id = headers["webhook-id"];
    const signature = headers["webhook-signature"];
    if (typeof id !== "string" || !receipt.safeParse(id).success ||
        typeof signature !== "string" || signature.length > 4096 ||
        bytes.length > 256 * 1024) return { status: "invalid" } as const;

    const signed = secrets.some((secret) => {
      try { verifyWebhook(bytes, headers, { secret }); return true; }
      catch (error) {
        if (error instanceof WebhookVerificationError) return false;
        throw error;
      }
    });
    if (!signed) return { status: "invalid" } as const;

    let payload: unknown;
    try { payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
    catch { return { status: "invalid" } as const; }
    if (!payload || typeof payload !== "object" || !("id" in payload) || payload.id !== id) return { status: "invalid" } as const;
    let parsed = event.safeParse(payload);
    let unsupported: string | undefined;
    if (!parsed.success) {
      // A content type this build does not list (a contact card, a link preview, an album): checked as if it were text so
      // everything else about the event is still verified, then reported as `unsupported` so the owner is told (E-625).
      const kind = (payload as { data?: { object?: { content?: { type?: unknown } } } }).data?.object?.content?.type;
      // Typing, reaction, receipt and edit signals are not messages: they stay ignored.
      if (typeof kind === "string" && /^[\w.-]{1,40}$/.test(kind) && !SIGNAL_KINDS.test(kind)) {
        const stand = structuredClone(payload) as unknown as { data: { object: { content: unknown } } };
        stand.data.object.content = { type: "text", text: "." };
        const again = event.safeParse(stand);
        if (again.success) { parsed = again; unsupported = kind; }
      }
    }
    if (!parsed.success) return { status: "ignored" } as const;
    const { data: { projectId: envelopeProject, object: message } } = parsed.data;
    const { sentBy, receivedBy, space } = message;
    if ([envelopeProject, message.projectId, sentBy.projectId, receivedBy.projectId, space.projectId].some((p) => p !== projectId) ||
        sentBy.id === receivedBy.id || sentBy.handle === receivedBy.handle ||
        !space.participantIds.includes(sentBy.id) || !space.participantIds.includes(receivedBy.id)) {
      return { status: "ignored" } as const;
    }
    return {
      status: "message",
      eventId: id,
      messageId: message.id,
      ...(message.parentMessageId ? { parentMessageId: message.parentMessageId } : {}),
      binding: { projectId, spaceId: space.id, senderId: sentBy.id, senderPhone: sentBy.handle, lineId: receivedBy.id, linePhone: receivedBy.handle },
      content: unsupported ? { type: "unsupported", kind: unsupported } as const : message.content,
    } as const;
  };
}
