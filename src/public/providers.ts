import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const e164 = z.string().regex(/^\+[1-9]\d{6,14}$/);
export const verificationCode = z.string().regex(/^\d{6}$/);

export const eligibleWhatsApp = (phone: string) => e164.safeParse(phone).success;

const event = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(z.object({ id: z.string().optional(), changes: z.array(z.object({ field: z.string(), value: z.object({
    messaging_product: z.literal("whatsapp"),
    metadata: z.object({ phone_number_id: z.string() }),
    messages: z.array(z.unknown()).optional(),
    statuses: z.array(z.unknown()).optional(),
  }) })) })),
});
const message = z.object({ id: z.string().min(1).max(256), from: z.string().regex(/^[1-9]\d{6,14}$/), timestamp: z.string().regex(/^\d{10}$/), type: z.string(), text: z.object({ body: z.string() }).optional() });
const billingStatus = z.object({ pricing: z.object({ billable: z.unknown().optional(), type: z.unknown().optional() }) });

export interface WhatsApp {
  verifyToken: string;
  verify(body: Buffer, signature: string): boolean;
  messages(payload: unknown, now: number): { id: string; sender: string; text: string; receivedAt?: number }[];
  observeStatus?(payload: unknown): void;
  send(phone: string, text: string, receivedAt?: number, subject?: string): Promise<"sent" | "retry" | "failed">;
}

export function metaWhatsApp(o: {
  token?: string; appSecret: string; verifyToken: string; numberId: string; wabaId?: string; version: string; fetch?: typeof fetch;
  allowSend?: (subject: string, phone: string) => boolean;
  onBillable?: () => void;
  onBlocked?: (subject: string, reason: string) => void;
  now?: () => number;
}): WhatsApp {
  if (!/^\d+$/.test(o.numberId) || (o.wabaId !== undefined && !/^\d+$/.test(o.wabaId)) || !/^v\d+\.\d+$/.test(o.version) || !o.appSecret || !o.verifyToken) throw new Error("Invalid public WhatsApp configuration.");
  let stopped = false;
  return {
    verifyToken: o.verifyToken,
    verify(body, signature) {
      if (!/^sha256=[a-f\d]{64}$/i.test(signature)) return false;
      return timingSafeEqual(createHmac("sha256", o.appSecret).update(body).digest(), Buffer.from(signature.slice(7), "hex"));
    },
    messages(payload, now) {
      const parsed = event.safeParse(payload);
      if (!parsed.success) return [];
      const messages = [];
      for (const { id: account, changes } of parsed.data.entry) {
        if (o.wabaId && account !== o.wabaId) continue;
        for (const { field, value } of changes) {
          if (field !== "messages" || value.metadata.phone_number_id !== o.numberId) continue;
          for (const input of value.messages ?? []) {
            const parsed = message.safeParse(input);
            if (!parsed.success) continue;
            const { id, from, timestamp, text, type } = parsed.data;
            const sender = `+${from}`;
            const age = now - Number(timestamp) * 1000;
            if (age < -60_000 || age > 600_000 || !eligibleWhatsApp(sender)) continue;
            messages.push({ id, sender, receivedAt: Number(timestamp) * 1000, text: type === "text" && text?.body ? text.body.trim().slice(0, 2000) : "/unsupported" });
          }
        }
      }
      return messages;
    },
    observeStatus(payload) {
      // Only call after verifying HMAC against the exact webhook body.
      const parsed = event.safeParse(payload);
      if (!parsed.success) return;
      const billable = parsed.data.entry.some(({ id: account, changes }) => (!o.wabaId || account === o.wabaId) && changes.some(({ field, value }) =>
        field === "messages" && value.metadata.phone_number_id === o.numberId && value.statuses?.some((status) => {
          const parsedStatus = billingStatus.safeParse(status);
          return parsedStatus.success && (parsedStatus.data.pricing.billable === true || parsedStatus.data.pricing.type === "regular");
        })));
      if (billable) {
        stopped = true;
        o.onBillable?.();
      }
    },
    async send(phone, text, receivedAt, subject) {
      const age = (o.now ?? Date.now)() - (receivedAt ?? NaN);
      // Leave headroom for transport and a provider clock that differs from ours.
      if (!eligibleWhatsApp(phone) || !(age >= 0 && age < 86_100_000) || !subject) {
        o.onBlocked?.(subject ?? "unattributed", "no-active-service-window");
        return "failed";
      }
      if (stopped || !o.token) {
        o.onBlocked?.(subject, stopped ? "billable-status" : "send-credential-disabled");
        return "failed";
      }
      try {
        if (o.allowSend?.(subject, phone) !== true) return "failed";
        const response = await (o.fetch ?? fetch)(`https://graph.facebook.com/${o.version}/${o.numberId}/messages`, {
          method: "POST",
          headers: { authorization: `Bearer ${o.token}`, "content-type": "application/json" },
          body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: phone.slice(1), type: "text", text: { body: text.slice(0, 3900), preview_url: false } }),
          signal: AbortSignal.timeout(12_000),
          redirect: "error",
        });
        if (response.ok) return "sent";
        return "failed";
      } catch {
        // The provider may have accepted a request whose response was lost. Avoid duplicating it.
        return "failed";
      }
    },
  };
}
