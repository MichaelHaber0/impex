// What the owner's own iMessage line looks like from the inside (E-357): connected or not, when a text last came in,
// what happened to IMPEX's replies, and the owner's last few words in that chat. Read-only, no message content of
// IMPEX's own replies (the ledger keeps hashes and states), nothing from a conversation that holds private business data.
import fs from "node:fs";
import type { PhotonOutbox } from "./outbox.ts";
import { lastPhotonReceivedAt } from "./receipts.ts";

interface SessionsLike { load(id: string): { messages: Array<{ role: string; text: string; at?: string; internal?: boolean; privateData?: boolean }> } | undefined }

export interface LineViewDeps {
  status: () => { state: string; projectId?: string; outbound?: string };
  outbox: Pick<PhotonOutbox, "counts" | "last">;
  receiptFile: string;
  /** The hub's chat to conversation map (photon-chats.json). */
  mapFile: string;
  sessions: SessionsLike;
  now?: () => number;
}

const STATES: Record<string, string> = {
  paired: "connected and paired with your phone",
  "awaiting-message": "waiting for your first text (set up, not yet paired)",
  expired: "set up but the pairing message expired: send the connect text again",
  disconnected: "not set up",
  "vault-locked": "unavailable: the IMPEX vault is locked",
};

function ago(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 2_880) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1_440)} days ago`;
}

export function createLineView(d: LineViewDeps) {
  const now = d.now ?? Date.now;
  function ownerWords(): string[] {
    try {
      const chats = (JSON.parse(fs.readFileSync(d.mapFile, "utf8")) as { chats?: Record<string, string> }).chats ?? {};
      const messages = Object.values(chats).flatMap((id) => d.sessions.load(id)?.messages ?? []);
      if (messages.some((m) => m.privateData === true)) return [];
      return messages.filter((m) => m.role === "user" && !m.internal && m.text.trim()).slice(-3)
        .map((m) => `${m.at ? `(${ago(now() - Date.parse(m.at))}) ` : ""}${m.text.replace(/\s+/g, " ").trim().slice(0, 200)}`);
    } catch { return []; }
  }
  return {
    /** The numbers behind the owner's line, for the ops view (E-470): state, reply states, how many never arrived. */
    summary(): { state: string; replies: Record<string, number>; neverDelivered: number } {
      const s = d.status();
      const replies = s.state === "paired" ? d.outbox.counts() : {};
      return { state: STATES[s.state] ?? s.state, replies, neverDelivered: (replies.failed ?? 0) + (replies.unknown ?? 0) };
    },
    describe(): string {
      const s = d.status();
      const lines = [`iMessage line: ${STATES[s.state] ?? s.state}.`];
      if (s.state !== "paired") return lines.join("\n");
      const received = lastPhotonReceivedAt(d.receiptFile);
      lines.push(received ? `Last text from you arrived ${ago(now() - received)}.` : "No text from you has arrived on this machine yet.");
      const last = d.outbox.last();
      lines.push(last ? `IMPEX's last reply part: ${last.state}, ${ago(now() - last.at)}.` : "IMPEX has not sent anything on this line yet.");
      const counts = d.outbox.counts();
      const total = Object.values(counts).reduce((a, b) => a + b, 0);
      if (total) lines.push(`Replies in the last 30 days by state: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ")}.`);
      const words = ownerWords();
      if (words.length) lines.push("Your last texts there (oldest first):", ...words.map((w) => `  ${w}`));
      return lines.join("\n");
    },
  };
}
export type LineView = ReturnType<typeof createLineView>;
