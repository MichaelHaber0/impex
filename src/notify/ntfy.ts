// A free alternative to SMS (ADR-0040): ntfy (ntfy.sh), an open-source push service. IMPEX posts to a private topic
// and the free ntfy app on Michael's phone shows it as a notification. No account, no cost, no phone number.
// The topic name is the only secret: anyone who knows it can read it, so it is long and random (IMPEX_NTFY_TOPIC).
import type { Channel } from "./notifier.ts";

export interface NtfyOptions {
  topic: string;
  /** Default https://ntfy.sh; a self-hosted ntfy server also works. */
  server?: string;
  fetch?: typeof globalThis.fetch;
}

export function createNtfyChannel(o: NtfyOptions): Channel {
  const fetchFn = o.fetch ?? globalThis.fetch;
  const url = `${(o.server ?? "https://ntfy.sh").replace(/\/+$/, "")}/${encodeURIComponent(o.topic)}`;
  return {
    name: "ntfy",
    priority: 25,
    kind: "push",
    async send(text, { title }) {
      const headers: Record<string, string> = { "content-type": "text/plain; charset=utf-8", Markdown: "yes" };
      // Header values must be plain ASCII.
      if (title) headers.Title = title.replace(/[^\x20-\x7e]/g, "").slice(0, 120) || "IMPEX";
      const res = await fetchFn(url, { method: "POST", headers, body: text.slice(0, 3800), signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`ntfy answered HTTP ${res.status}`);
    },
  };
}
