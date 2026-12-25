// The two small Photon signals that show a person IMPEX is paying attention: "Read" under their message and the typing
// dots; and the request that takes a message back. A read mark is for the whole conversation, POST /spaces/{id}/read: Photon's changelog of 2026-12-12 replaced the
// mark for one message, and a message with content {type:"message.read"} is refused on iMessage since then (422
// UNSUPPORTED_CONTENT, seen live 2026-12-22, E-1304). Typing is a message with content {type:"typing", active}. The
// installed SDK (0.10.0) predates all of them, so these are raw requests, but they go through the same transport allow-list and
// send-body gate as every other Photon call (ADR-0145). The signals are optional: a failure is reported to `onError`, never
// thrown into the task.
import { backgroundBody, type BackgroundChoice } from "./background.ts";
import { assertPhotonSendBody, photonRequestAllowed } from "./capabilities.ts";

export interface PhotonSignalsOptions {
  projectId: string;
  apiKey: string;
  request?: typeof fetch;
  signal?: AbortSignal;
  onError?: (event: string, data: { status: number | string }) => void;
}

export function createPhotonSignals(o: PhotonSignalsOptions) {
  const request = o.request ?? globalThis.fetch;
  async function post(path: string, body: unknown, idempotencyKey?: string, method = "POST"): Promise<void> {
    const url = `https://api.photon.codes/v1/projects/${encodeURIComponent(o.projectId)}${path}`;
    if (!photonRequestAllowed(method, url)) throw Object.assign(new Error("This Photon request is not allowed."), { refused: true });
    const response = await request(new Request(url, {
      method, redirect: "error",
      headers: {
        Authorization: `Bearer ${o.apiKey}`, "Photon-Version": "2026-07-01",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.any([AbortSignal.timeout(10_000), ...(o.signal ? [o.signal] : [])]),
    }));
    if (!response.ok) throw Object.assign(new Error("Photon refused the request."), { status: response.status });
  }
  const fail = (event: string) => (e: unknown) => o.onError?.(event, { status: (e as { status?: number })?.status ?? "no_answer" });
  return {
    /** Marks the conversation read up to now, as the line `lineId`. Keyed by the newest message so a repeat is harmless. */
    markRead(spaceId: string, lineId: string, messageId: string): Promise<void> {
      return post(`/spaces/${encodeURIComponent(spaceId)}/read?actorId=${encodeURIComponent(lineId)}`, undefined, "read-" + messageId)
        .catch(fail("photon_mark_read_failed"));
    },
    /** Shows the typing dots (or stops them with active=false). */
    typing(spaceId: string, lineId: string, active = true): Promise<void> {
      const body = { spaceId, senderId: lineId, content: { type: "typing", active } };
      try { assertPhotonSendBody(body); } catch (e) { return Promise.resolve(fail("photon_typing_failed")(e)); }
      return post("/messages", body).catch(fail("photon_typing_failed"));
    },
    /**
     * Takes back a message IMPEX sent less than two minutes ago. Done when Photon has accepted that (202; the message's `deletedAt`
     * shows when it is gone) or it was gone already (204); throws with Photon's `status` when it refuses.
     */
    takeBack(messageId: string): Promise<void> {
      return post(`/messages/${encodeURIComponent(messageId)}`, undefined, undefined, "DELETE");
    },
    /** Sets (or clears) the conversation's chat background. Resolves true when Photon accepted it (202; the outcome arrives later as space.updated). */
    async background(spaceId: string, lineId: string, choice: BackgroundChoice): Promise<boolean> {
      try {
        const body = backgroundBody(choice);
        await post(`/spaces/${encodeURIComponent(spaceId)}?actorId=${encodeURIComponent(lineId)}`, body, undefined, "PATCH");
        return true;
      } catch (e) { fail("photon_background_failed")(e); return false; }
    },
  };
}
