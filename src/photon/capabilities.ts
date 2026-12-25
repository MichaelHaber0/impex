// What IMPEX can do on iMessage through Photon Beta, and the one gate every Photon request passes (ADR-0145).
// Evidence for each row: the installed SDK (@photon-ai/api 0.10.0, its generated types) and Photon's Beta docs
// (https://photon.codes/docs/beta/llms-full.txt, read 2026-12-09). Nothing here is inferred from Apple internals.
// The gate fails closed: an operation that is not listed as usable, or a request that is not on the allow-list, is
// refused before it leaves the process. Nothing billable beyond the Photon plan's included use can be reached.

export type PhotonCapabilityStatus =
  /** Built and proven on a real phone in a live two-way test. */
  | "verified"
  /** Built and covered by mocked tests only; no live proof yet. */
  | "implemented"
  /** Photon Beta supports it; IMPEX does not use it yet. */
  | "supported"
  /** Usable only within a stated restriction. */
  | "restricted"
  /** Needs Photon Stable, a dedicated line, or another platform. */
  | "other-platform"
  /** No API exists for it. */
  | "unavailable"
  /** Needs a permission or plan step only the owner can take. */
  | "needs-authorization";

export interface PhotonCapability {
  status: PhotonCapabilityStatus;
  /** Any use could cost money beyond the plan's included allowance. Billable rows are never usable. */
  billable: boolean;
  /** One sentence the model and the owner can read. */
  note: string;
  evidence: string;
}

const SDK = "@photon-ai/api 0.10.0 types";
const DOCS_IMESSAGE = "docs/beta/get-started/imessage";
const DOCS_PLANS = "docs/beta/plans-and-billing/plans";

/** The registry. Change a status only with evidence; "verified" needs the owner's live phone test. */
export const PHOTON_CAPABILITIES = {
  "text.receive": { status: "implemented", billable: false, note: "Text from the paired owner in the direct conversation reaches IMPEX.", evidence: SDK + " message.received" },
  "text.send": { status: "implemented", billable: false, note: "Plain-text replies in the same blue conversation, after the owner has texted first.", evidence: SDK + " sendMessage text" },
  "text.long": { status: "restricted", billable: false, note: "Long replies are split into parts of at most 3,000 characters; Photon rejects over-long parts (MESSAGE_TOO_LONG) and publishes no exact limit.", evidence: SDK + " MessageTooLongProblem" },
  "text.markdown": { status: "unavailable", billable: false, note: "iMessage shows plain text only; Markdown is rewritten as plain text before sending.", evidence: SDK + " TextContent.format plain" },
  "reply.inline": { status: "implemented", billable: false, note: "An answer that comes after newer messages is sent as a native reply to the message it answers.", evidence: SDK + " SendMessageRequest.parentMessageId; " + DOCS_IMESSAGE },
  "attachment.receive": { status: "implemented", billable: false, note: "Photos, videos, documents and other files up to 10 MB are downloaded and given to IMPEX; nothing received is ever run.", evidence: SDK + " getAttachment/downloadAttachment" },
  "attachment.send": { status: "implemented", billable: false, note: "Files IMPEX made (documents, images, spreadsheets, reports) up to 10 MB are sent as attachments.", evidence: SDK + " uploadAttachment + attachment content" },
  "voice.receive": { status: "implemented", billable: false, note: "Voice messages are transcribed when a free voice engine is set up.", evidence: SDK + " VoiceContent" },
  "voice.send": { status: "implemented", billable: false, note: "M4A or CAF audio is sent as a voice message.", evidence: SDK + " VoiceContent; " + DOCS_IMESSAGE },
  "link.send": { status: "implemented", billable: false, note: "Links go as plain text; iMessage makes its own previews.", evidence: SDK + " TextContent" },
  "read.send": { status: "implemented", billable: false, note: "IMPEX marks the owner's messages read when it picks them up.", evidence: "POST /spaces/{id}/read?actorId=<line> marks the conversation read (202 or 204); Photon's Beta changelog 2026-12-12 and iMessage capability table (shared line: yes, with an opted-in assignment), read 2026-12-22. As a message (content message.read) iMessage refuses it since then: 422 UNSUPPORTED_CONTENT, seen live 2026-12-22 (E-1304)" },
  "read.receive": { status: "implemented", billable: false, note: "When the person's read receipts are on, IMPEX records that its message was read.", evidence: SDK + " MessageReadContent + ReceivedImessageMessage.parentMessageId; " + DOCS_IMESSAGE },
  "typing.send": { status: "implemented", billable: false, note: "A typing indicator shows only while a task is really running.", evidence: "@photon-ai/api 0.12.0 SendTypingContent: POST /messages with content {type:\"typing\", active} (the /typing route was removed, 2026-12-09)" },
  "delivery.status": { status: "implemented", billable: false, note: "IMPEX asks what became of each text until Photon says delivered or failed. Without a confirmation nobody knows whether a text arrived: never say it was delivered or lost.", evidence: SDK + " SentMessageStatus, getMessage; api-reference/messages 'dispatched or accepted doesn't confirm delivery', with the reason in acceptance.code, read 2026-12-23 (E-1305)" },
  "message.unsend": { status: "restricted", billable: false, note: "A text that nobody confirms within a minute is taken back and sent once more; the chat then shows that a message was unsent. Never offer to take one back.", evidence: "docs/beta/messaging/imessage/edit-and-unsend and api-reference/messages/delete-a-message, read 2026-12-25: DELETE /messages/{id} within two minutes on either line type, 202 or 204; not yet seen on a phone (E-1305)" },
  "history.read": { status: "supported", billable: false, note: "Photon can list a conversation's messages; IMPEX keeps its own history and does not use this yet.", evidence: SDK + " listMessages" },
  "send.first": { status: "restricted", billable: false, note: "On a shared line IMPEX can only reply after the person has texted the line first; reminders reach a person who has.", evidence: DOCS_IMESSAGE + " 'The person texts first'" },
  "group.chat": { status: "other-platform", billable: true, note: "Group chats need a dedicated line ($250 a month on Business); the shared line is direct chats only.", evidence: SDK + " SHARED_LINE_GROUP_UNSUPPORTED; " + DOCS_PLANS },
  "reaction.send": { status: "other-platform", billable: false, note: "Tapbacks are only on Photon Stable, not Beta.", evidence: DOCS_IMESSAGE + " Beta warning" },
  "message.edit": { status: "supported", billable: false, note: "Editing a sent text works on Photon Beta (five times within 15 minutes); IMPEX does not use it.", evidence: "docs/beta/messaging/imessage/edit-and-unsend, read 2026-12-25" },
  "message.effect": { status: "other-platform", billable: false, note: "Message effects are only on Photon Stable.", evidence: DOCS_IMESSAGE + " Beta warning" },
  "interactive.poll": { status: "other-platform", billable: false, note: "Polls and interactive messages are only on Photon Stable.", evidence: DOCS_IMESSAGE + " Beta warning" },
  "space.background": { status: "implemented", billable: false, note: "IMPEX can set the conversation's chat background to one of Apple's built-in presets (such as silver), or clear it; iMessage shows it on both phones.", evidence: "Photon API spec 2026-07-01 (api.photon.codes/openapi.json): PATCH /v1/projects/{id}/spaces/{spaceId} body {background:{type:\"preset\",preset:SpaceBackgroundPresetName}} answers 202 and reports space.updated or space.update.failed; the docs' iMessage background feature lives under Spectrum. Not yet proven on the shared line" },
  "sticker.send": { status: "unavailable", billable: false, note: "There is no sticker content type.", evidence: SDK + " ImessageMessageContent" },
  "sms.fallback": { status: "unavailable", billable: true, note: "IMPEX never sends SMS or MMS; a message the owner sends as SMS (green) is ignored.", evidence: DOCS_PLANS + " SMS parts billed; webhook accepts platform imessage only" },
  "line.dedicated": { status: "other-platform", billable: true, note: "Dedicated iMessage lines cost $250 a month; IMPEX never provisions one.", evidence: DOCS_PLANS },
  "user.add": { status: "needs-authorization", billable: false, note: "Adding another person needs the owner to create a shared-line assignment in Photon (25 on the free plan).", evidence: DOCS_PLANS + "; " + DOCS_IMESSAGE },
} as const satisfies Record<string, PhotonCapability>;

export type PhotonCapabilityId = keyof typeof PHOTON_CAPABILITIES;

const USABLE = new Set<PhotonCapabilityStatus>(["verified", "implemented", "restricted"]);

/** True only for an operation IMPEX has built and that cannot bill. */
export function photonCan(id: string): boolean {
  const row = (PHOTON_CAPABILITIES as Record<string, PhotonCapability>)[id];
  return Boolean(row && !row.billable && USABLE.has(row.status));
}

/** Throws with the row's own note when the operation is not usable (unknown ids included). */
export function assertPhotonCapability(id: string): void {
  if (photonCan(id)) return;
  const row = (PHOTON_CAPABILITIES as Record<string, PhotonCapability>)[id];
  throw new Error(row ? `iMessage cannot do this: ${row.note}` : "iMessage cannot do this operation.");
}

// The Photon API routes IMPEX may call. Everything else (number purchases, dedicated lines, billing, API keys,
// webhook settings, assignments writes) is refused at the transport, whatever code asks for it.
const ROUTES: readonly { method: string; path: RegExp; capability?: PhotonCapabilityId }[] = [
  { method: "POST", path: /^\/v1\/projects\/pho_prj_[\w-]+\/messages$/ },
  { method: "GET", path: /^\/v1\/projects\/pho_prj_[\w-]+\/messages\/[\w-]+$/ },
  { method: "DELETE", path: /^\/v1\/projects\/pho_prj_[\w-]+\/messages\/[\w-]+$/, capability: "message.unsend" },
  { method: "POST", path: /^\/v1\/projects\/pho_prj_[\w-]+\/attachments$/, capability: "attachment.send" },
  { method: "GET", path: /^\/v1\/projects\/pho_prj_[\w-]+\/attachments\/[\w-]+(?:\/content)?$/, capability: "attachment.receive" },
  { method: "PATCH", path: /^\/v1\/projects\/pho_prj_[\w-]+\/spaces\/pho_spc_[\w-]+$/, capability: "space.background" },
  { method: "POST", path: /^\/v1\/projects\/pho_prj_[\w-]+\/spaces\/pho_spc_[\w-]+\/read$/, capability: "read.send" },
  { method: "GET", path: /^\/v1\/projects\/pho_prj_[\w-]+\/platforms\/imessage\/assignments$/ },
];

/** The transport gate: a Photon request is allowed only on a listed route whose capability is usable. */
export function photonRequestAllowed(method: string, url: string): boolean {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return false; }
  if (parsed.origin !== "https://api.photon.codes") return false;
  const route = ROUTES.find((r) => r.method === method.toUpperCase() && r.path.test(parsed.pathname));
  return Boolean(route && (!route.capability || photonCan(route.capability)));
}

const SEND_TYPES = new Map<string, PhotonCapabilityId>([["text", "text.send"], ["attachment", "attachment.send"], ["voice", "voice.send"], ["typing", "typing.send"]]);

/**
 * Checks an outgoing message body before it is sent: only text, attachment, voice or a typing indicator, to an iMessage space, with no
 * channel options for other platforms (email, telegram) and no reply-to until inline replies are built.
 */
export function assertPhotonSendBody(body: unknown): void {
  if (!body || typeof body !== "object") throw new Error("iMessage cannot do this operation.");
  const record = body as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key === "content" || key === "spaceId" || key === "senderId") continue;
    if (key === "parentMessageId" && typeof record[key] === "string") { assertPhotonCapability("reply.inline"); continue; }
    assertPhotonCapability("sms.fallback"); // email/telegram/other-platform options, or anything unknown
  }
  const content = record.content as { type?: unknown } | undefined;
  const capability = typeof content?.type === "string" ? SEND_TYPES.get(content.type) : undefined;
  if (!capability) {
    const asked = content?.type === "reaction" ? "reaction.send" : content?.type === "message.update" ? "message.edit" : "sticker.send";
    assertPhotonCapability(asked);
  }
  assertPhotonCapability(capability!);
}

/** A short plain description for the model, so it never promises what iMessage cannot do. */
export function photonCapabilityBrief(): string {
  const can = Object.entries(PHOTON_CAPABILITIES).filter(([id]) => photonCan(id)).map(([, row]) => row.note);
  const cannot = Object.entries(PHOTON_CAPABILITIES)
    .filter(([id, row]) => !photonCan(id) && row.status !== "supported")
    .map(([, row]) => row.note);
  return [
    "This chat is iMessage. It can: " + can.join(" "),
    "It cannot: " + cannot.join(" "),
    "Do not offer reactions, edits, effects, polls, stickers or group chats here.",
  ].join("\n");
}
