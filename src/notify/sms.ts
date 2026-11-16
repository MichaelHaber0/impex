// Outbound SMS through Twilio's REST API (ADR-0020): a real text message to Michael's phone, with plain
// fetch and no SDK. Outbound only: receiving SMS needs a public webhook, which Telegram and WhatsApp already cover.
import type { Channel } from "./notifier.ts";

export interface SmsOptions {
  accountSid: string;
  authToken: string;
  from: string;
  to: string;
  fetch?: typeof globalThis.fetch;
}

// One SMS segment is 160 characters and Twilio rejects bodies over 1600; long results belong in the chat window.
const MAX_SMS = 1200;

export function smsBody(text: string, title?: string): string {
  const full = title ? `${title}\n${text}` : text;
  return full.length > MAX_SMS ? `${full.slice(0, MAX_SMS - 40)}… (full text in the IMPEX window)` : full;
}

export function createSmsChannel(o: SmsOptions): Channel {
  const fetchFn = o.fetch ?? globalThis.fetch;
  const scrub = (s: string) => s.split(o.authToken).join("[REDACTED]");
  return {
    name: "sms",
    priority: 30,
    kind: "push",
    async send(text, { title }) {
      let res: Response;
      try {
        res = await fetchFn(`https://api.twilio.com/2010-04-01/Accounts/${o.accountSid}/Messages.json`, {
          method: "POST",
          headers: {
            authorization: `Basic ${Buffer.from(`${o.accountSid}:${o.authToken}`).toString("base64")}`,
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({ To: o.to, From: o.from, Body: smsBody(text, title) }).toString(),
          signal: AbortSignal.timeout(20_000),
        });
      } catch (e) {
        throw new Error(scrub(`SMS request failed: ${e instanceof Error ? e.message : String(e)}`));
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: string; code?: number };
        throw new Error(scrub(`SMS failed: ${data.message ?? `HTTP ${res.status}`}${data.code ? ` (Twilio ${data.code})` : ""}`));
      }
    },
  };
}
