const broker = "http://127.0.0.1:7711";

/** What a verification email is for: starting an account, or resetting a password. */
export type EmailPurpose = "signup" | "reset";

export function brokerVerificationEmail() {
  return {
    /** Whether a code for `purpose` can be sent now; sign-ups close when only the share kept for resets is left (E-12). */
    async available(purpose: EmailPurpose = "signup"): Promise<boolean> {
      try {
        const response = await fetch(`${broker}/v1/readiness`, { redirect: "error", signal: AbortSignal.timeout(1500) });
        const ready = response.ok ? (await response.json()) as { enrollment?: unknown; signup?: unknown } : {};
        return (purpose === "signup" ? ready.signup : ready.enrollment) === true;
      } catch { return false; }
    },
    async send(email: string, code: string, purpose: EmailPurpose = "signup"): Promise<boolean> {
      try {
        const response = await fetch(`${broker}/v1/registration/email`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ email, code, purpose }), redirect: "error", signal: AbortSignal.timeout(15_000),
        });
        return response.ok;
      } catch { return false; }
    },
  };
}

export async function relayBrokerWebhook(bytes: Buffer, signature: string): Promise<boolean> {
  try {
    const response = await fetch(`${broker}/v1/whatsapp/webhook`, {
      method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": signature },
      body: new Uint8Array(bytes), redirect: "error", signal: AbortSignal.timeout(16_000),
    });
    return response.ok;
  } catch { return false; }
}

export async function brokerBilling(token: string, control?: "whatsapp" | "all"): Promise<unknown> {
  const path = control ? `stop/${control}` : "usage";
  const res = await fetch(`${broker}/v1/${path}`, {
    method: control ? "POST" : "GET", headers: { authorization: `Bearer ${token}` },
    redirect: "error", signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error("Billing broker request failed.");
  return res.json();
}
